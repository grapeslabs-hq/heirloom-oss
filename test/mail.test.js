// server/mail.js: when Heirloom sends, what goes to the SMTP server, how each of its answers counts, and the emails of the
// accounts. The stories' emails are in test/emails.test.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { createMailer } from '../server/mail.js'
import { composeAccountEmail } from '../server/emails.js'
import { mailImages } from '../server/mail-html.js'
import { CODES } from '../server/i18n.js'

const SMTP = { host: '127.0.0.1', port: 587, secure: false, from: 'heirloom@example.test' }
const quiet = { warn() {} }
const fake = (answer) => {
  const sent = []
  return { sent, async sendMail(m) { sent.push(m); if (answer instanceof Error) throw answer; return {} } }
}
const smtpError = (responseCode, code = 'EENVELOPE') => Object.assign(new Error('no'), { code, ...(responseCode ? { responseCode } : {}) })

test('without SMTP_HOST nothing is sent: "skipped"', async () => {
  const mailer = createMailer({ log: quiet })
  assert.equal(mailer.enabled, false)
  assert.deepEqual(await mailer.send({ to: 'sam@example.test', subject: 'x', text: 'x' }), { status: 'skipped' })
})

test('a message carries the sender, the signature, the reply address and the same Message-ID when it is tried again', async () => {
  const out = fake()
  const mailer = createMailer({ smtp: SMTP, replyTo: 'help@example.test', transport: out, log: quiet })
  const m = { to: 'sam@example.test', subject: 'Hi', text: 'Hello', html: '<p>Hello</p>', idempotencyKey: 'heirloom-1' }
  assert.deepEqual(await mailer.send(m), { status: 'sent' })
  await mailer.send(m)
  await mailer.send({ to: 'sam@example.test', subject: 'Hi', text: 'Hello', idempotencyKey: 'other' })
  const [first, again, other] = out.sent
  assert.deepEqual(first.from, { name: 'Heirloom', address: 'heirloom@example.test' })
  assert.equal(first.text, 'Hello\n\n-- \nHeirloom')
  assert.equal(first.replyTo, 'help@example.test')
  assert.match(first.messageId, /^<[0-9a-f]{32}@example\.test>$/)
  assert.equal(again.messageId, first.messageId)
  assert.notEqual(other.messageId, first.messageId)
  assert.equal('html' in other, false)
})

test('answers: a 5xx is a refusal; a 4xx, a wrong password and no connection are tried again; no address in the log', async () => {
  const cases = [[smtpError(550), 'failed'], [smtpError(421), 'retry'], [smtpError(535, 'EAUTH'), 'retry'], [smtpError(0, 'ECONNECTION'), 'retry'], [smtpError(0, 'ETIMEDOUT'), 'retry']]
  for (const [error, want] of cases) {
    const warnings = []
    const mailer = createMailer({ smtp: SMTP, transport: fake(error), log: { warn: (m) => warnings.push(m) } })
    const r = await mailer.send({ to: 'sam@example.test', subject: 'x', text: 'x' })
    assert.deepEqual(r, want === 'retry' ? { status: 'retry', tried: true } : { status: 'failed' }, `${error.code} ${error.responseCode}`)
    for (const m of warnings) assert.doesNotMatch(m, /sam@example\.test/)
  }
})

/** A mail server for one test: `starttls` is its answer to STARTTLS; `lines` collects what it was told. */
async function smtpServer(lines, { starttls = '250 ok' } = {}) {
  const server = net.createServer((socket) => {
    let buffer = ''
    let data = false
    socket.write('220 test ready\r\n')
    socket.on('data', (chunk) => {
      buffer += chunk
      for (let end; (end = buffer.indexOf('\r\n')) >= 0;) {
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        lines.push(line)
        if (data) { if (line === '.') { data = false; socket.write('250 queued\r\n') } continue }
        if (/^DATA/i.test(line)) { data = true; socket.write('354 go on\r\n') } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n')
        else socket.write(`${/^STARTTLS/i.test(line) ? starttls : '250 ok'}\r\n`)
      }
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return server
}

test('a message really goes over SMTP, and with TLS required nothing goes to a server that offers none', async () => {
  const lines = []
  const server = await smtpServer(lines, { starttls: '502 not here' })
  try {
    const port = server.address().port
    const open = createMailer({ smtp: { ...SMTP, port }, log: quiet })
    assert.deepEqual(await open.send({ to: 'sam@example.test', subject: 'Hi there', text: 'Hello Sam' }), { status: 'sent' })
    for (const line of ['MAIL FROM:<heirloom@example.test>', 'RCPT TO:<sam@example.test>', 'Subject: Hi there', 'Hello Sam']) assert.ok(lines.includes(line), line)
    lines.length = 0
    const strict = createMailer({ smtp: { ...SMTP, port, requireTls: true, user: 'u', password: 'secret' }, log: quiet })
    assert.deepEqual(await strict.send({ to: 'sam@example.test', subject: 'x', text: 'x' }), { status: 'retry', tried: true })
    assert.equal(lines.some((l) => /^(AUTH|MAIL|RCPT|DATA)/i.test(l)), false, lines.join())
  } finally { server.close() }
})

test('the account emails in every language: the link in both parts, its own picture, nothing left unfilled', () => {
  const link = 'https://heirloom.example/reset?token=abc'
  for (const language of CODES) {
    for (const kind of ['verify', 'reset', 'exists']) {
      const where = `${kind}, ${language}`
      const { subject, text, html } = composeAccountEmail(kind, language, { link })
      assert.ok(subject && !/[\n{}]/.test(subject), `${where}: ${subject}`)
      assert.doesNotMatch(text + html.replace(/<style[\s\S]*?<\/style>/g, ''), /\{\w*\}|undefined|mail\./, where)
      assert.ok(text.includes(link) && html.includes(`href="${link}"`), where)
      assert.equal(mailImages.attachments(html).length, 1, where)
    }
  }
})
