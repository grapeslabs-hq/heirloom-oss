// Accounts (server/auth.js): the first one with the setup code, sign-up closed after it, invitations, confirming an
// address, resetting and changing a password, deleting an account, and the limits on guessing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { start, form, cookieHeader, fakeMailer, signIn, guest, createProject, flashOf, PERSON, DAY } from './helpers.js'

const PASSWORD = 'correct horse battery'
const account = (over = {}) => ({ name: 'Olive', email: PERSON.email, password: PASSWORD, ...over })
const tokenOf = (text) => /token=([A-Za-z0-9_-]+)/.exec(text)[1]
const settle = () => new Promise((r) => setTimeout(r, 20))
const sessionOf = (res) => cookieHeader(res).find((c) => c.startsWith('heirloom_sid='))
const open = (t, cookie, p = '/app') => t.req(p, { headers: { cookie } })

test('the first account needs the setup code; without mail it is signed in at once, and sign-up then closes', async () => {
  const t = await start({ mailer: fakeMailer({ enabled: false }) })
  try {
    assert.equal(t.code.length, 12)
    assert.equal(fs.statSync(path.join(t.dataDir, 'setup-code')).mode & 0o777, 0o600)
    assert.match(await (await t.req('/signup')).text(), /name="code"/)
    for (const code of ['', 'wrong', `${t.code}x`]) assert.equal((await form(t, '/signup', account({ code }))).status, 403, code)
    assert.equal(t.db.countUsers(), 0)
    const made = await form(t, '/signup', account({ code: t.code }))
    assert.equal(made.status, 303)
    assert.equal((await open(t, sessionOf(made))).status, 200)
    assert.ok(!fs.existsSync(path.join(t.dataDir, 'setup-code')), 'the code is used up')
    assert.notEqual(t.db.userByEmail(PERSON.email).password, PASSWORD)
    const second = await form(t, '/signup', account({ email: 'eve@example.test' }))
    assert.equal(second.status, 403)
    assert.equal((await t.req('/signup')).status, 403)
    assert.equal(t.db.countUsers(), 1)
    assert.equal(t.mailer.sent.length, 0)
  } finally { await t.close() }
})

test('with mail an address is confirmed before it can sign in, with the link and the password', async () => {
  const t = await start()
  try {
    const made = await form(t, '/signup', account({ code: t.code }))
    assert.equal(made.status, 200)
    assert.equal(sessionOf(made), undefined)
    await settle()
    const mail = t.mailer.to(PERSON.email)[0]
    const token = tokenOf(mail.text)
    const early = await form(t, '/signin', { email: PERSON.email, password: PASSWORD })
    assert.equal(early.status, 403)
    assert.equal(sessionOf(early), undefined)
    await settle()
    const fresh = tokenOf(t.mailer.to(PERSON.email).at(-1).text)
    assert.equal((await t.req(`/verify?token=${token}`)).status, 404, 'the earlier link no longer works')
    assert.equal((await t.req(`/verify?token=${fresh}`)).status, 200)
    assert.equal(t.db.userByEmail(PERSON.email).verified_at, null, 'opening the link confirms nothing')
    assert.equal((await form(t, '/verify', { token: fresh, password: 'not this one at all' })).status, 403)
    const done = await form(t, '/verify', { token: fresh, password: PASSWORD })
    assert.equal(done.status, 303)
    assert.equal((await open(t, sessionOf(done))).status, 200)
    assert.equal((await form(t, '/verify', { token: fresh, password: PASSWORD })).status, 404, 'once')
  } finally { await t.close() }
})

test('no answer says whether an address has an account', async () => {
  const t = await start({ settings: { allowSignup: true } })
  try {
    await signIn(t, PERSON)
    const again = await form(t, '/signup', account())
    const other = await form(t, '/signup', account({ email: 'new@example.test' }))
    assert.equal(again.status, other.status)
    assert.equal((await again.text()).replaceAll(PERSON.email, 'X'), (await other.text()).replaceAll('new@example.test', 'X'))
    const known = await form(t, '/forgot', { email: PERSON.email })
    const unknown = await form(t, '/forgot', { email: 'nobody@example.test' })
    assert.equal(known.status, unknown.status)
    assert.equal((await known.text()).replaceAll(PERSON.email, 'X'), (await unknown.text()).replaceAll('nobody@example.test', 'X'))
  } finally { await t.close() }
})

test('a forgotten password: the link sets a new one, once, and signs out every session', async () => {
  const t = await start()
  try {
    const me = await signIn(t, PERSON)
    await form(t, '/forgot', { email: PERSON.email })
    await settle()
    const token = tokenOf(t.mailer.to(PERSON.email)[0].text)
    assert.equal((await t.req(`/reset?token=${token}`)).status, 200)
    assert.equal((await form(t, '/reset', { token, password: 'short' })).status, 400)
    assert.equal((await form(t, '/reset', { token, password: PASSWORD })).status, 200)
    assert.equal((await me.get('/app')).status, 303)
    assert.equal((await form(t, '/reset', { token, password: PASSWORD })).status, 404)
    assert.equal((await form(t, '/signin', { email: PERSON.email, password: PASSWORD })).status, 303)
    // an hour is all it lives
    await form(t, '/forgot', { email: PERSON.email })
    await settle()
    const late = tokenOf(t.mailer.to(PERSON.email).at(-1).text)
    t.advance(3600e3 + 1)
    assert.equal((await t.req(`/reset?token=${late}`)).status, 404)
  } finally { await t.close() }
})

test('the Account page: change the name and password; deleting removes everything, with the password and a tick', async () => {
  const t = await start({ mailer: fakeMailer({ enabled: false }) })
  try {
    const made = await form(t, '/signup', account({ code: t.code }))
    const cookie = sessionOf(made)
    const page = await (await open(t, cookie, '/account')).text()
    const csrf = /name="csrf" value="([^"]+)"/.exec(page)[1]
    const post = (p, fields) => form(t, p, { csrf, ...fields }, { cookie })
    assert.equal((await post('/account', { name: 'Olivia' })).status, 303)
    assert.equal(t.db.userByEmail(PERSON.email).name, 'Olivia')
    assert.equal((await form(t, '/account', { csrf: 'wrong', name: 'Eve' }, { cookie })).status, 403)
    assert.equal((await post('/account/password', { current: 'nope nope nope', password: 'another long one' })).status, 403)
    const other = sessionOf(await form(t, '/signin', { email: PERSON.email, password: PASSWORD }))
    assert.equal((await post('/account/password', { current: PASSWORD, password: 'another long one' })).status, 303)
    assert.equal((await open(t, cookie)).status, 200, 'this browser stays signed in')
    assert.equal((await open(t, other)).status, 303, 'every other one is signed out')
    await createProject({ csrf, post: (p, fields) => form(t, p, fields, { cookie }) })
    assert.equal((await post('/account/delete', { current: 'another long one' })).status, 400)
    assert.equal((await post('/account/delete', { current: PASSWORD, confirm: 'yes' })).status, 403)
    assert.equal((await post('/account/delete', { current: 'another long one', confirm: 'yes' })).status, 303)
    assert.equal(t.db.countUsers(), 0)
    assert.equal(t.db.projectsOf(t.db.userByEmail(PERSON.email)?.id || 'none').length, 0)
    assert.equal((await open(t, cookie)).status, 303)
  } finally { await t.close() }
})

test('a family invitation lets one person make an account while sign-up is closed', async () => {
  const t = await start()
  try {
    const me = await signIn(t, PERSON)
    const { id } = await createProject(me)
    assert.equal(flashOf(await me.post(`/app/p/${id}/family/invite`, { csrf: me.csrf, name: 'Zia Lucia', email: 'lucia@example.test' })), 'family_invited')
    const invite = /\/invite\/[A-Za-z0-9_-]{43}/.exec(t.mailer.to('lucia@example.test')[0].text)[0]
    const seen = await guest(t).get(invite)
    assert.equal(seen.status, 200)
    assert.match(await seen.text(), /\/signup\?next=/)
    assert.equal((await t.req(`/signup?next=${invite}`)).status, 200)
    assert.equal((await t.req('/signup')).status, 403)
    assert.match(await (await t.req(`/signup?next=${invite}`)).text(), /value="lucia@example\.test"/, 'the invited address is filled in')
    // the link makes an account for the invited address only, so it cannot be used to send mail to anybody else
    const before = t.mailer.sent.length
    assert.equal((await form(t, '/signup', account({ name: 'Eve', email: 'stranger@example.test', next: invite }))).status, 403)
    await settle()
    assert.equal(t.mailer.sent.length, before)
    assert.equal((await form(t, '/signup', account({ name: 'Lucia', email: 'lucia@example.test', next: invite }))).status, 200)
    assert.equal(t.db.countUsers(), 2)
    await settle()
    const token = tokenOf(t.mailer.to('lucia@example.test').at(-1).text)
    const done = await form(t, '/verify', { token, password: PASSWORD, next: invite })
    assert.equal(done.headers.get('location'), invite)
    const cookie = sessionOf(done)
    const joined = await open(t, cookie, invite)
    assert.equal(joined.headers.get('location'), `/app/shared/${id}`)
    assert.equal((await open(t, cookie, `/app/shared/${id}`)).status, 200)
    assert.equal((await open(t, cookie, `/app/p/${id}`)).status, 404, 'reading, not organizing')
    // an account made from an invitation reads: it adds no storytellers, so it sends no mail and stores nothing
    const home = await (await open(t, cookie)).text()
    assert.match(home, /made from a family invitation/)
    assert.doesNotMatch(home, /href="\/app\/new/)
    const csrf = /name="heirloom-csrf" content="([^"]+)"/.exec(home)[1]
    const fields = { csrf, name: 'Own', relationship: '', email: 'own@example.test', language: 'en', timezone: 'Europe/Rome', cadence: 'weekly', day: '0', monthday: '1', hour: '10', theme: 'open', avoid: '', note: '' }
    const sent = t.mailer.sent.length
    assert.equal((await form(t, '/app/projects', fields, { cookie })).status, 403)
    assert.equal(t.mailer.sent.length, sent)
    t.db.updateUser(t.db.userByEmail('lucia@example.test').id, { organizer: 1 }) // server/cli.js organizer
    assert.equal((await form(t, '/app/projects', fields, { cookie })).status, 303)
    // taken: nobody else can use it
    assert.equal((await form(t, '/signup', account({ name: 'Tom', email: 'tom@example.test', next: invite }))).status, 403)
    assert.equal(t.db.countUsers(), 2)
  } finally { await t.close() }
})

test('without mail the Family Circle says that nobody can be invited by email', async () => {
  const t = await start({ mailer: fakeMailer({ enabled: false }) })
  try {
    const me = await signIn(t, PERSON)
    const { id } = await createProject(me)
    const page = await (await me.get(`/app/p/${id}/family`)).text()
    assert.doesNotMatch(page, /action="\/app\/p\/[^"]+\/family\/invite"/)
    assert.match(page, /family\/link/, 'the read link still works')
  } finally { await t.close() }
})

test('wrong passwords and setup codes lock the caller for an hour, also when sent all at once', async () => {
  const t = await start({ trustProxy: true, mailer: fakeMailer({ enabled: false }) })
  try {
    const from = (ip) => ({ 'x-forwarded-for': ip })
    const codes = await Promise.all(Array.from({ length: 12 }, () => form(t, '/signup', account({ code: 'wrong' }), from('198.51.100.7'))))
    assert.ok(codes.some((r) => r.status === 429))
    assert.equal((await form(t, '/signup', account({ code: t.code }), from('198.51.100.7'))).status, 429)
    assert.equal((await form(t, '/signup', account({ code: t.code }), from('198.51.100.8'))).status, 303)
    const guesses = await Promise.all(Array.from({ length: 25 }, () => form(t, '/signin', { email: PERSON.email, password: 'a wrong guess here' }, from('203.0.113.5'))))
    assert.ok(guesses.filter((r) => r.status === 403).length <= 10, 'no more than ten are checked')
    assert.equal((await form(t, '/signin', { email: PERSON.email, password: PASSWORD }, from('203.0.113.5'))).status, 429)
    assert.equal((await form(t, '/signin', { email: PERSON.email, password: PASSWORD }, from('203.0.113.6'))).status, 303, 'the person is not locked out')
    t.advance(3600e3 + 1)
    assert.equal((await form(t, '/signin', { email: PERSON.email, password: PASSWORD }, from('203.0.113.5'))).status, 303)
  } finally { await t.close() }
})

test('a post from another site is refused; the next address never leaves the app', async () => {
  const t = await start({ mailer: fakeMailer({ enabled: false }) })
  try {
    const cross = await t.req('/signup', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'cross-site' }, body: new URLSearchParams(account({ code: t.code })).toString() })
    assert.equal(cross.status, 400)
    assert.equal(t.db.countUsers(), 0)
    await signIn(t, PERSON)
    const { safeNext } = await import('../server/auth.js')
    for (const next of ['https://evil.example/', '//evil.example', '/\\evil.example', '/app/../signin', '/invite/short', '/app\nx', '', null]) assert.equal(safeNext(next), '/app', String(next))
    for (const next of ['/account', '/app/new', '/app/p/abcdefgh/s/abcdefgh', `/invite/${'a'.repeat(43)}`]) assert.ok(safeNext(next).startsWith('/'), next)
  } finally { await t.close() }
})

test('on a server the session cookie is __Host- and Secure', async () => {
  const t = await start({ onServer: true, mailer: fakeMailer({ enabled: false }) })
  try {
    const made = await form(t, '/signup', account({ code: t.code }))
    const cookie = made.headers.getSetCookie().find((c) => c.includes('heirloom_sid='))
    assert.match(cookie, /^__Host-heirloom_sid=/)
    for (const flag of [/HttpOnly/i, /Secure/i, /SameSite=Lax/i, /Path=\//i]) assert.match(cookie, flag)
    t.advance(15 * DAY)
    assert.equal((await open(t, cookie.split(';')[0])).status, 303, 'and it expires')
  } finally { await t.close() }
})

test('invitations to storytellers sent at once do not pass the once-a-day limit', async () => {
  const t = await start()
  try {
    const me = await signIn(t, PERSON)
    const { id } = await createProject(me)
    t.advance(DAY + 1)
    const slow = t.mailer.send
    t.mailer.send = async (m) => { await settle(); return slow(m) }
    const answers = await Promise.all(Array.from({ length: 12 }, () => me.post(`/app/p/${id}/welcome`, { csrf: me.csrf })))
    assert.equal(answers.filter((r) => flashOf(r) === 'welcome_sent').length, 1)
    assert.equal(t.mailer.to('rosa@example.test').length, 2)
    assert.equal(t.db.projectGet(id).welcome_count, 2)
    // a send that fails gives its place back
    t.advance(DAY + 1)
    t.mailer.status = 'failed'
    assert.equal(flashOf(await me.post(`/app/p/${id}/welcome`, { csrf: me.csrf })), 'welcome_failed')
    assert.equal(t.db.projectGet(id).welcome_count, 2)
  } finally { await t.close() }
})

test('an account nobody confirmed and that holds nothing goes after a week', async () => {
  const t = await start()
  try {
    t.db.createUser({ email: 'never@example.test', name: 'Never', password: 'x' })
    await signIn(t, PERSON)
    t.advance(6 * DAY)
    t.db.purgeSessions()
    assert.ok(t.db.userByEmail('never@example.test'))
    t.advance(2 * DAY)
    t.db.purgeSessions()
    assert.equal(t.db.userByEmail('never@example.test'), null)
    assert.ok(t.db.userByEmail(PERSON.email))
  } finally { await t.close() }
})
