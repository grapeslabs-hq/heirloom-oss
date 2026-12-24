// Accounts kept by Heirloom itself: sign up, sign in, confirm an email address, reset a password, the Account page.
// Storytellers have none: the link in their email is all they need (server/routes-guest.js).
//
// - The first account needs the setup code the server prints at start (and keeps in DATA_DIR/setup-code), so a stranger
//   cannot claim a server that was just installed.
// - After that, new accounts are open only with ALLOW_SIGNUP=true, or from an invitation of the family (/invite/<link>)
//   nobody has taken yet: the people you invite can always make one.
// - While email is on, an address must be confirmed before it can sign in. The link alone confirms nothing; it asks for
//   the password too, so only whoever chose it can finish.
// - No answer says whether an address has an account while email is on.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import * as views from './views-auth.js'
import { composeAccountEmail } from './emails.js'
import { find } from './tokens.js'
import { checkPassword, hashPassword, passwordOk, MIN_PASSWORD } from './password.js'
import { t, currentLanguage, matchLanguage } from './i18n.js'

export const VERIFY_MS = 24 * 3600e3
const SIGNUPS_PER_HOUR = 100
export const RESET_MS = 3600e3
export const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/
const INVITE = /^\/invite\/([A-Za-z0-9_-]{43})$/
const PAGE = /^\/(account|app(\/(p\/[A-Za-z0-9_-]{8,24}(\/s\/[A-Za-z0-9_-]{8,24})?|shared\/[A-Za-z0-9_-]{8,24}))?)$/

/** Where to go after signing in: a page of the app, the account page or an invitation. Never another site. */
export const safeNext = (v) => (PAGE.test(String(v || '')) || INVITE.test(String(v || '')) ? String(v) : '/app')

/** The most entries a limit's table holds: expired ones go first, then the oldest. */
function makeRoom(map, max, expired) {
  if (map.size < max) return
  for (const [k, v] of map) if (expired(v)) map.delete(k)
  for (const k of map.keys()) { if (map.size < max) break; map.delete(k) }
}

const timeZone = (v) => {
  try { if (v) new Intl.DateTimeFormat('en', { timeZone: String(v) }); else return null } catch { return null }
  return String(v).slice(0, 60)
}
const oneLine = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/**
 * The setup code while there is no account: written to DATA_DIR/setup-code (read it with `node server/cli.js
 * setup-code`) and kept until the first account exists.
 */
export function setupCode(db, dataDir) {
  const file = path.join(dataDir, 'setup-code')
  if (db.countUsers()) { fs.rmSync(file, { force: true }); return null }
  try { const kept = fs.readFileSync(file, 'utf8').trim(); if (kept) return kept } catch { /* not there yet */ }
  const code = randomBytes(9).toString('base64url')
  fs.writeFileSync(file, `${code}\n`, { mode: 0o600 })
  return code
}

/** `web`: what app.js gives its routes (cookies, limits, answers, the CSRF checks). */
export function createAuth({ db, mailer, config, web, log = console }) {
  const { cookies, html, redirect, limited, strikes, readForm, sameOrigin, formCsrfOk, message, sessionSeconds, onDelete } = web
  const inFlight = new Map() // address -> { n, expires }: emails per address and hour
  const mailedTooOften = (address) => {
    const now = Date.now()
    let e = inFlight.get(address)
    if (!e || e.expires < now) { makeRoom(inFlight, 10_000, (x) => x.expires < now); e = { n: 0, expires: now + 3600e3 }; inFlight.set(address, e) }
    return ++e.n > 3
  }

  /** Sends without making the answer wait for the mail server (and so without telling, by time, whether one was sent). */
  function sendMail(kind, to, makeLink, lang) {
    // counted before the link is made: a new link ends the earlier one, which a stranger must not be able to do at will
    if (mailedTooOften(to.toLowerCase())) return
    const m = composeAccountEmail(kind, lang, { link: makeLink() })
    void mailer.send({ to, subject: m.subject, text: m.text, html: m.html }).then((r) => {
      if (r.status !== 'sent') log.error(`heirloom: the ${kind} email could not be sent (${r.status})`)
    }).catch((e) => log.error(`heirloom: the ${kind} email failed: ${e.message}`))
  }
  const link = (pathname, params) => `${config.publicUrl}${pathname}?${new URLSearchParams(params)}`
  const sendVerify = (user, next) => sendMail('verify', user.email, () => link('/verify', { token: db.createToken(user.id, 'verify', VERIFY_MS), next }), currentLanguage())

  function startSession(req, res, user, next) {
    db.deleteSession(cookies.read(req))
    const sid = db.createSession({ sub: user.id, csrf: randomBytes(24).toString('base64url') }, sessionSeconds * 1000)
    return redirect(res, next, [cookies.set(req, sid, sessionSeconds)])
  }

  const page = (res, p, status = 200) => html(res, status, p, { 'Referrer-Policy': 'same-origin' })
  // An invitation nobody has taken lets one account be made, for the address it was sent to and no other: so a link
  // cannot be used to send mail to strangers. While that address is not confirmed, the sign-up can be done again. Such
  // an account reads what was shared with it; it does not add storytellers (server/cli.js organizer changes that).
  const invitationOf = (next) => {
    const row = find(db, INVITE.exec(next)?.[1], 'invite')
    return row ? db.memberGet(row.prompt_id) : null
  }
  const invited = (next) => {
    const member = invitationOf(next)
    if (!member || member.user_id) return false
    const made = member.signup_user && db.user(member.signup_user)
    return !made || (mailer.enabled && !made.verified_at)
  }
  const signUpOpen = (next) => config.allowSignup || db.countUsers() === 0 || invited(next)
  const tooMany = (res) => message(res, null, t('common.error_title'), t('common.too_many'), 429)

  // Failed passwords count per address and caller, and per caller: a stranger cannot lock out the person.
  const failKeys = (req, address) => [`pw:${cookies.limitKey(req)}:${address.toLowerCase()}`, `pw:${cookies.limitKey(req)}`]
  const lockedOut = ([one, all]) => strikes.over(one, 10) || strikes.over(all, 50)
  const failed = (keys) => { for (const k of keys) strikes.hit(k) }
  const checking = new Map() // key -> password checks still running, so guesses sent at once cannot pass the lockout
  const running = (keys, by) => { for (const k of keys) { const n = (checking.get(k) || 0) + by; if (n) checking.set(k, n); else checking.delete(k) } }
  /** Whether the password is right; null when this caller is locked out. */
  async function check([one, all], password, hash) {
    if (strikes.over(one, 10 - (checking.get(one) || 0)) || strikes.over(all, 50 - (checking.get(all) || 0))) return null
    running([one, all], 1)
    try {
      const ok = await checkPassword(password, hash)
      if (!ok) failed([one, all])
      return ok
    } finally { running([one, all], -1) }
  }

  async function signIn(req, res, form) {
    const address = oneLine(form.get('email'), 254)
    const next = safeNext(form.get('next'))
    const user = db.userByEmail(address)
    const ok = await check(failKeys(req, address), form.get('password'), user?.password)
    if (ok === null) return tooMany(res)
    // An address not confirmed yet gets the same answer as a wrong password (else signing up and then in would tell
    // whether the address had an account), and the link again.
    const unconfirmed = ok && !user.verified_at && mailer.enabled
    if (unconfirmed) sendVerify(user, next)
    if (!ok || unconfirmed) {
      return page(res, views.signInPage({ next, email: address, error: mailer.enabled ? t('auth.signin.bad_mail') : t('auth.signin.bad'), canSignUp: signUpOpen(next) }), 403)
    }
    const tz = timeZone(form.get('tz'))
    if (tz) db.updateUser(user.id, { tz })
    return startSession(req, res, user, next)
  }

  async function signUp(req, res, form) {
    const next = safeNext(form.get('next'))
    if (!signUpOpen(next)) return page(res, views.signUpClosedPage({ next }), 403)
    const name = oneLine(form.get('name'), 100)
    const address = oneLine(form.get('email'), 254)
    const password = String(form.get('password') || '')
    const first = db.countUsers() === 0
    const again = (error, status = 400) => page(res, views.signUpPage({ next, name, email: address, error, needCode: first }), status)
    if (first) {
      const given = Buffer.from(oneLine(form.get('code'), 100))
      // read now: the code may be newer than the server's start (the last account was deleted)
      const want = Buffer.from(String(setupCode(db, config.dataDir) || ''))
      if (lockedOut(failKeys(req, 'setup'))) return tooMany(res)
      if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) { failed(failKeys(req, 'setup')); return again(t('auth.signup.code_bad'), 403) }
    }
    if (!name) return again(t('auth.name.required'))
    if (!EMAIL.test(address)) return again(t('auth.email.invalid'))
    if (!passwordOk(password)) return again(t('auth.password.short', { count: MIN_PASSWORD }))
    const member = !first && !config.allowSignup ? invitationOf(next) : null
    if (member && address.toLowerCase() !== member.email.toLowerCase()) return again(t('auth.signup.invited_address'), 403)
    // with sign-up open to anyone, the whole server sends only so many confirmations an hour
    if (!first && config.allowSignup && mailer.enabled) {
      if (strikes.over('signups', SIGNUPS_PER_HOUR)) return tooMany(res)
      strikes.hit('signups')
    }
    const hash = await hashPassword(password)
    const existing = db.userByEmail(address)
    if (existing?.verified_at || (existing && !mailer.enabled)) {
      if (!mailer.enabled) return again(t('auth.signup.exists'), 409)
      sendMail('exists', existing.email, () => link('/forgot', {}), currentLanguage())
      return page(res, views.checkMailPage({ email: address }))
    }
    // an address nobody has confirmed yet is free to take again: the link goes to whoever reads it, and asks for this password
    const profile = { name, password: hash, language: matchLanguage(form.get('lang')) || currentLanguage(), tz: timeZone(form.get('tz')) }
    // another first account may have been made while the password was hashed: the code is used up
    if (first && db.countUsers() !== 0) return page(res, views.signUpClosedPage({ next }), 403)
    let id = existing?.id ?? db.userByEmail(address)?.id
    if (id && !existing) return again(t('auth.signup.exists'), 409)
    if (id) db.updateUser(id, profile)
    else {
      // another request may have used the invitation while the password was hashed
      if (member && !invited(next)) return page(res, views.signUpClosedPage({ next }), 403)
      id = db.createUser({ ...profile, email: address, verified: !mailer.enabled, organizer: !member })
      if (member) db.memberUpdate(member.id, { signup_user: id })
    }
    fs.rmSync(path.join(config.dataDir, 'setup-code'), { force: true })
    log.log(`heirloom: account ${id} created`)
    if (!mailer.enabled) return startSession(req, res, db.user(id), next)
    sendVerify(db.user(id), next)
    return page(res, views.checkMailPage({ email: address }))
  }

  async function verify(req, res, form) {
    const token = String(form.get('token') || '')
    const next = safeNext(form.get('next'))
    const user = db.tokenUser(token, 'verify')
    if (!user) return page(res, views.linkExpiredPage(), 404)
    const ok = await check(failKeys(req, user.email), form.get('password'), user.password)
    if (ok === null) return tooMany(res)
    if (!ok) {
      return page(res, views.verifyPage({ token, next, email: user.email, error: t('auth.account.wrong_password') }), 403)
    }
    // signed up again while the password was checked: this is no longer the account it opened
    if (db.tokenUser(token, 'verify')?.password !== user.password) return page(res, views.linkExpiredPage(), 404)
    db.useToken(token)
    db.verifyUser(user.id)
    return startSession(req, res, user, next)
  }

  function forgot(req, res, form) {
    const address = oneLine(form.get('email'), 254)
    if (!EMAIL.test(address)) return page(res, views.forgotPage({ mail: true, error: t('auth.email.invalid') }), 400)
    const user = db.userByEmail(address)
    if (user) sendMail('reset', user.email, () => link('/reset', { token: db.createToken(user.id, 'reset', RESET_MS) }), user.language || currentLanguage())
    return page(res, views.forgotPage({ mail: true, sent: address }))
  }

  async function reset(req, res, form) {
    const token = String(form.get('token') || '')
    const user = db.tokenUser(token, 'reset')
    if (!user) return page(res, views.linkExpiredPage(), 404)
    const password = String(form.get('password') || '')
    if (!passwordOk(password)) return page(res, views.resetPage({ token, error: t('auth.password.short', { count: MIN_PASSWORD }) }), 400)
    const hash = await hashPassword(password)
    if (!db.tokenUser(token, 'reset')) return page(res, views.linkExpiredPage(), 404)
    db.useToken(token)
    db.updateUser(user.id, { password: hash })
    db.verifyUser(user.id) // the link reached their address
    db.endSessions(user.id)
    return page(res, views.resetDonePage())
  }

  async function account(req, res, session, p, form) {
    const user = db.user(session.sub)
    const show = (extra, status = 200) => page(res, views.accountPage({ user: web.viewer(session), profile: db.user(session.sub), ...extra }), status)
    if (!form) return show({ saved: web.query(req).get('saved') })
    if (!formCsrfOk(req, session, form)) return message(res, session, t('common.error_title'), t('common.page_expired'), 403)
    if (p === '/account') {
      const name = oneLine(form.get('name'), 100)
      if (!name) return show({ error: t('auth.name.required') }, 400)
      db.updateUser(user.id, { name })
      return redirect(res, '/account?saved=profile')
    }
    const ok = await check(failKeys(req, user.email), form.get('current'), user.password)
    if (ok === null) return tooMany(res)
    if (!ok) return show({ error: t('auth.account.wrong_password') }, 403)
    if (p === '/account/password') {
      const password = String(form.get('password') || '')
      if (!passwordOk(password)) return show({ error: t('auth.password.short', { count: MIN_PASSWORD }) }, 400)
      db.updateUser(user.id, { password: await hashPassword(password) })
      db.endSessions(user.id, cookies.read(req))
      db.dropTokens(user.id)
      return redirect(res, '/account?saved=password')
    }
    if (form.get('confirm') !== 'yes') return show({ error: t('auth.account.delete_confirm') }, 400)
    db.deletePerson(user.id)
    onDelete(user.id)
    log.log(`heirloom: account ${user.id} deleted by its owner`)
    return redirect(res, '/', [cookies.clear(req)])
  }

  /** Answers the account addresses; false for any other. */
  async function handle(req, res, url, session) {
    const p = url.pathname
    const get = req.method === 'GET' || req.method === 'HEAD'
    const post = req.method === 'POST'
    if (p === '/account' || p === '/account/password' || p === '/account/delete') {
      if (!get && !post) return false
      if (!session) { redirect(res, views.signInHref('/account')); return true }
      if (get) { if (p !== '/account') { redirect(res, '/account'); return true } await account(req, res, session, p, null); return true }
      if (limited(`auth:${cookies.limitKey(req)}`, 30)) { tooMany(res); return true }
      await account(req, res, session, p, await readForm(req) || new URLSearchParams())
      return true
    }
    if (!['/signin', '/signup', '/forgot', '/reset', '/verify'].includes(p) || !(get || post)) return false
    if (get) {
      const next = safeNext(url.searchParams.get('next'))
      const token = url.searchParams.get('token') || ''
      if (p === '/signin') {
        if (session) redirect(res, next)
        else page(res, views.signInPage({ next, canSignUp: signUpOpen(next), mail: mailer.enabled }))
      } else if (p === '/signup') {
        if (session) redirect(res, next)
        else if (!signUpOpen(next)) page(res, views.signUpClosedPage({ next }), 403)
        else {
          const first = db.countUsers() === 0
          const email = !first && !config.allowSignup ? invitationOf(next)?.email : ''
          page(res, views.signUpPage({ next, email: email || '', needCode: first }))
        }
      } else if (p === '/forgot') page(res, views.forgotPage({ mail: mailer.enabled }))
      else if (p === '/reset') db.tokenUser(token, 'reset') ? page(res, views.resetPage({ token })) : page(res, views.linkExpiredPage(), 404)
      else {
        const user = db.tokenUser(token, 'verify')
        user ? page(res, views.verifyPage({ token, next, email: user.email })) : page(res, views.linkExpiredPage(), 404)
      }
      return true
    }
    if (limited(`auth:${cookies.limitKey(req)}`, 30)) { tooMany(res); return true }
    const form = await readForm(req)
    if (!form || !sameOrigin(req)) { message(res, null, t('common.error_title'), t('common.page_expired'), 400); return true }
    if (p === '/signin') await signIn(req, res, form)
    else if (p === '/signup') await signUp(req, res, form)
    else if (p === '/verify') await verify(req, res, form)
    else if (p === '/reset') await reset(req, res, form)
    else if (mailer.enabled) forgot(req, res, form)
    else page(res, views.forgotPage({ mail: false }))
    return true
  }

  return { handle }
}
