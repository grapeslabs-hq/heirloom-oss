// Outgoing mail through your own SMTP server (SMTP_HOST, MAIL_FROM, ...: .env.example). Without SMTP_HOST nothing is
// sent and every message counts as "skipped": a storyteller is reached by email only, so without it no invitation and no
// question ever goes out. An HTML message takes its pictures along: they are found in the HTML when it is sent
// (server/mail-html.js), so nothing has to carry them until then.
//
// No log line holds an address, a message body or the password.
import { createHash } from 'node:crypto'
import { createTransport } from 'nodemailer'
import { CODES } from './i18n.js'
import { mailImages } from './mail-html.js'

/** One of the app's languages for a tag such as 'pt-BR', else 'en'. */
export function mailLanguage(tag) {
  const base = String(tag || '').trim().toLowerCase().split(/[-_]/)[0]
  return CODES.includes(base) ? base : 'en'
}

// The greeting with and without a name.
const GREETINGS = {
  en: ['Hello {name},', 'Hello,'],
  es: ['Hola, {name}:', 'Hola:'],
  fr: ['Bonjour {name},', 'Bonjour,'],
  pt: ['Olá, {name},', 'Olá,'],
  it: ['Ciao {name},', 'Ciao,'],
  de: ['Hallo {name},', 'Hallo,'],
  sv: ['Hej {name},', 'Hej,'],
  da: ['Hej {name},', 'Hej,'],
  hi: ['नमस्ते {name},', 'नमस्ते,'],
  pl: ['Cześć, {name},', 'Cześć,'],
}

/** The first line of an email in `language`. `name` as the app shows it (line breaks and control characters dropped). */
export function greeting(language, name) {
  const [named, anonymous] = GREETINGS[mailLanguage(language)]
  const clean = Array.from(String(name ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, 80).join('').trim()
  return clean ? named.replace('{name}', () => clean) : anonymous
}

/** Whether `value` is an address an email can go to (one address, no spaces or line breaks). */
export const isEmail = (value) => typeof value === 'string' && value.length <= 254 && /^[^\s@<>()",;:]+@[^\s@<>()",;:]+$/.test(value)

/**
 * Heirloom's mailer. send() answers { status, tried? }: 'sent' (the SMTP server accepted it), 'failed' (it refused it for
 * good: a 5xx answer), 'retry' (it could not be reached or asked to try later) or 'skipped' (email is off).
 * `smtp`: readConfig().smtp, or null. `transport`: a stand-in (tests).
 */
export function createMailer({ smtp = null, replyTo = '', transport = null, log = console } = {}) {
  const out = transport || (smtp && createTransport({
    // without TLS from the start, insist on STARTTLS: else whoever sits in between can remove it and read along
    host: smtp.host, port: smtp.port, secure: smtp.secure, requireTLS: !smtp.secure && !!smtp.requireTls,
    ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.password } } : {}),
    connectionTimeout: 15e3, greetingTimeout: 15e3, socketTimeout: 30e3,
  }))
  const from = smtp?.from || ''
  return {
    enabled: !!out,
    async send({ to, subject, text, html, idempotencyKey }) {
      if (!out) return { status: 'skipped' }
      // The same message keeps the same Message-ID on a retry, so a mail server that did take it can recognise it.
      const id = idempotencyKey && `<${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32)}@${from.split('@')[1] || 'heirloom'}>`
      const attachments = mailImages.attachments(html)
      try {
        await out.sendMail({
          from: { name: 'Heirloom', address: from }, to: { name: '', address: to }, subject, text: `${text}\n\n-- \nHeirloom`, ...(html ? { html } : {}),
          ...(attachments.length ? { attachments } : {}), ...(replyTo ? { replyTo } : {}), ...(id ? { messageId: id } : {}),
        })
        return { status: 'sent' }
      } catch (e) {
        const code = Number(e.responseCode) || 0
        log.warn(`heirloom: the mail server did not take an email (${e.code || 'error'}${code ? ` ${code}` : ''})`)
        // a wrong password (EAUTH) or no TLS (ETLS) is the operator's to fix: keep the message and try again
        return code >= 500 && e.code !== 'EAUTH' && e.code !== 'ETLS' ? { status: 'failed' } : { status: 'retry', tried: true }
      }
    },
  }
}

/**
 * A name as an email shows it. The organizer types the storyteller's name and Heirloom then mails that person: free text
 * there would turn an invitation into a message of the organizer's choosing. Links, addresses and anything but letters,
 * digits, spaces and . ' - are dropped, and what is left is short; `fallback` stands in when nothing is.
 */
/** An address of a site inside free text: refused in every text that goes into an email or in front of the family. */
export const LINK = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.|[\p{L}\p{N}-]+\.\p{L}{2,}\/|[\p{L}\p{N}-]+\.(?:com|net|org|info|biz|xyz|top|io|app|dev|link|click|shop|site|online|ru|cn)(?![\p{L}\p{N}]))/iu

export function mailName(value, { max = 40, fallback = '' } = {}) {
  const s = String(value ?? '').normalize('NFKC')
    .replace(/\S*(?:[a-z][a-z0-9+.-]*:\/\/|www\.|@)\S*/gi, ' ')
    .replace(/\S*\p{L}\.\p{L}{2,}\S*/gu, ' ')
    .replace(/[^\p{L}\p{M}\p{N} '’.-]/gu, ' ')
    .replace(/\s+/g, ' ').trim()
  return Array.from(s).slice(0, max).join('').trim() || fallback
}
