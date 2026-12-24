// The Heirloom request handler. Everything it needs comes in through createApp(), so tests can run it with an in-memory
// database, a fake mailer and a clock of their own. It serves the landing page and the User guide, the accounts
// (server/auth.js), the storytellers' pages (routes-guest.js), the family's (routes-reader.js) and the organizer's
// (routes-app.js), and it owns the scheduler that sends what is due.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { timingSafeEqual, createHash } from 'node:crypto'
import * as views from './views.js'
import { createAuth } from './auth.js'
import { t, withLanguage, currentLanguage, requestLanguage, addressLanguage, matchLanguage, cookieLanguage, landingPath, CODES, SOURCE } from './i18n.js'
import { languageHeaders } from './lib/i18n-server.js'
import { securityHeaders } from './lib/security.js'
import { createRateLimiter, createCsrfCheck } from './lib/session.js'
import { sendProblem, wantsHtml } from './lib/problem.js'
import { createEmails } from './emails.js'
import { createProjects } from './projects.js'
import { createAdaptive } from './adaptive.js'
import { createMedia } from './media.js'
import { createFiles } from './files.js'
import { createScheduler } from './scheduler.js'
import { createGuestRoutes } from './routes-guest.js'
import { createReaderRoutes } from './routes-reader.js'
import { createSigner } from './signed.js'
import { createFamily } from './family.js'
import { createBook } from './book.js'
import { FLASH } from './views-app.js'
import { createAppRoutes } from './routes-app.js'

// The files the browser loads: all of public/ (the app's own, the shared interface parts in ui/, the landing page's
// pictures in screens/), the compiled User guide and the texts. Nothing else is served.
const TYPES = { js: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', ico: 'image/x-icon' }
const PUBLIC = new URL('../public/', import.meta.url)
const STATIC = Object.fromEntries(
  fs.readdirSync(PUBLIC, { recursive: true })
    .map((f) => String(f).split(path.sep).join('/'))
    .filter((f) => /^(?:(?:screens|ui)\/)?[A-Za-z0-9][A-Za-z0-9._-]*\.(js|css|svg|png|webp|ico)$/.test(f) || /^guide\/[a-z]{2}\.json$/.test(f))
    .map((f) => [`/${f}`, { body: fs.readFileSync(new URL(f, PUBLIC)), type: TYPES[f.split('.').pop()] }]),
)
for (const code of CODES) STATIC[`/locales/${code}.json`] = { body: fs.readFileSync(new URL(`../locales/${code}.json`, import.meta.url)), type: TYPES.json }
// Revalidated on every load (no-cache + ETag): after an upgrade, pages never run yesterday's script against today's API.
for (const f of Object.values(STATIC)) f.etag = `"${createHash('sha256').update(f.body).digest('base64url').slice(0, 22)}"`
// The compiled User guide of each language has the /guide page's <title>.
const GUIDE_TITLES = Object.fromEntries(CODES.map((code) => [code, JSON.parse(STATIC[`/guide/${code}.json`].body).title]))

/** The session cookie's base name (server/lib/session.js makes it __Host-heirloom_sid in production and over HTTPS). */
export const SESSION_COOKIE = 'heirloom_sid'
// The largest real request is a story of 10,000 characters in a script that takes nine bytes a character in a form.
const MAX_BODY = 128 * 1024

/**
 * `session`: lib/session.js createSession({ net, cookie: SESSION_COOKIE }) (server/index.js): whose X-Forwarded-*
 * to believe (TRUST_PROXY), the client address, and the cookies (__Host- and Secure in production and over HTTPS).
 * `config`: server/config.js readConfig(). `mailer`: server/mail.js. `storage`: server/storage.js. `ai`:
 * { llm: server/lib/ai.js createLlm(), enabled() }.
 */
export function createApp({ db, mailer, config, session: cookies, storage, files = createFiles({ storage, enabled: config.filesEnabled, audioMaxMinutes: config.audioMaxMinutes }), ai = { llm: null, enabled: () => false }, log = console, now = Date.now, bodyMs = 30e3 }) {
  const PUBLIC_URL = config.publicUrl.replace(/\/+$/, '')
  const SESSION_S = Math.floor((config.sessionDays || 14) * 86400)
  // The headers of every answer (server/lib/security.js): a strict policy, nothing from anywhere else.
  const SECURITY_HEADERS = securityHeaders()
  /**
   * What only some pages need, set over SECURITY_HEADERS: `files` (photos and recordings show from blob: addresses while
   * they are added) and `mic` (a storyteller's page that records a voice memo or dictates: the microphone for this page
   * only; the camera and the rest stay off).
   */
  function pageHeaders(res, { files: handlesFiles = false, mic = false } = {}) {
    if (mic || (handlesFiles && (files.enabled() || db.anyFiles()))) {
      res.setHeader('Content-Security-Policy', securityHeaders({ add: { 'img-src': ['blob:'], 'media-src': ['blob:'] } })['Content-Security-Policy'])
    }
    if (mic) res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), payment=()')
  }

  // ---- sessions: the cookie holds a random id; the account is read on every request, so a deleted one ends at once.
  function readSession(req) {
    const s = db.getSession(cookies.read(req))
    const user = s?.sub && db.user(s.sub)
    return user ? { sub: s.sub, csrf: s.csrf, name: user.name, email: user.email, language: user.language, tz: user.tz, theme: user.theme || null } : null
  }

  // ---- rate limits (server/lib/session.js createRateLimiter): a fixed window per key, keys from cookies.limitKey(req)
  // (an IPv6 client counts as its /64). A full table drops expired windows and then the oldest, never everything.
  const MAX_KEYS = 10_000
  const perMinute = createRateLimiter({ windowMs: 60e3, maxKeys: MAX_KEYS, now })
  const limited = (key, max = 30) => perMinute.limited(key, max)
  // Wrong passwords and setup codes lock for an hour; only failures count.
  const strikes = createRateLimiter({ windowMs: 3600e3, maxKeys: MAX_KEYS, now })

  // ---- the core loop: projects, the emails, the scheduler (server/projects.js, emails.js, scheduler.js)
  const emails = createEmails({ db, mailer, publicUrl: PUBLIC_URL, log, now, canRecord: (project) => files.enabled() && !project.storage_full_at })
  const adaptive = createAdaptive({ ai, db, log })
  const media = createMedia({ db, files, log, now })
  const projects = createProjects({ db, emails, log, adaptive, ai, maxProjects: config.maxProjects, now })
  const signer = createSigner(db)
  const family = createFamily({ db, emails, signer, log, projects, enabled: config.familyEnabled, now })
  const book = createBook({ db, signer, publicUrl: PUBLIC_URL, enabled: config.bookEnabled })
  const scheduler = createScheduler({ db, projects, emails, media, log, now })

  // ---- responses
  // (SECURITY_HEADERS are set on every response as it starts: the request handler at the end)
  function send(res, status, body, headers = {}) {
    res.writeHead(status, { 'Cache-Control': 'no-store', ...headers })
    res.end(body)
  }
  const html = (res, status, page, headers = {}) => send(res, status, page, { 'Content-Type': 'text/html; charset=utf-8', ...languageHeaders(currentLanguage()), ...headers })
  const json = (res, status, value) => send(res, status, JSON.stringify(value), { 'Content-Type': 'application/json; charset=utf-8', 'Content-Language': currentLanguage() })
  const problemTo = (res, status, detail, extra) => sendProblem(res, status, undefined, detail, { extra, headers: { 'Content-Language': currentLanguage() } })
  const redirect = (res, location, setCookies = []) => send(res, 303, '', { Location: location, ...(setCookies.length ? { 'Set-Cookie': setCookies } : {}) })
  // The signed-in person as the pages show them: their name, theme, the CSRF token of their forms and the account page.
  const viewer = (session) => session && { name: session.name, username: session.email, csrf: session.csrf, theme: session.theme, account: '/account' }
  const message = (res, session, title, text, status = 200) => { const p = views.messagePage({ user: viewer(session), title, message: text, status }); return html(res, p.status, p.html) }
  /**
   * An error answer: a browser (Accept: text/html, outside /api/) gets the error page in the app's look; /api/ paths and
   * every other client get Problem Details (server/lib/problem.js).
   */
  function errorAnswer(req, res, session, status) {
    const p = new URL(req.url, 'http://x').pathname
    if (!p.startsWith('/api/') && wantsHtml(req)) return html(res, status, views.errorPage({ status, user: viewer(session) }))
    return problemTo(res, status)
  }

  /** The request's body as text; null when it is too large, cut off, or not all here within `bodyMs`. */
  async function readBody(req) {
    const chunks = []
    let size = 0
    const slow = setTimeout(() => { log.warn('heirloom: a request body did not arrive in time, dropped'); req.destroy() }, bodyMs)
    try {
      // Too large is still read to its end, and thrown away: leaving the rest unread would wedge a connection a proxy reuses.
      for await (const c of req) {
        size += c.length
        if (size <= MAX_BODY) chunks.push(c)
      }
    } catch { return null } finally { clearTimeout(slow) }
    return size > MAX_BODY ? null : Buffer.concat(chunks).toString('utf8')
  }
  /** A JSON body (the uploader's calls): an object, or null when it is not JSON, too large or not an object. */
  async function readJson(req) {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return null
    const body = await readBody(req)
    try { const v = JSON.parse(body); return v && typeof v === 'object' && !Array.isArray(v) ? v : null } catch { return null }
  }
  async function readForm(req) {
    if (!/^application\/x-www-form-urlencoded\b/i.test(req.headers['content-type'] || '')) return null
    const body = await readBody(req)
    return body === null ? null : new URLSearchParams(body)
  }

  // Same origin (server/lib/session.js createCsrfCheck: Sec-Fetch-Site and Origin must say this app, PUBLIC_URL). On top of
  // it Heirloom asks for the session's own CSRF token: in the form, or in X-Heirloom-CSRF on an API call (which the
  // shared check also requires, so a call with that header and neither Origin nor Sec-Fetch-Site still reaches the token check).
  const sameOrigin = createCsrfCheck({ origin: PUBLIC_URL })
  const sameOriginApi = createCsrfCheck({ origin: PUBLIC_URL, header: 'x-heirloom-csrf' })
  const tokenEq = (a, b) => {
    const x = Buffer.from(String(a || ''))
    const y = Buffer.from(String(b || ''))
    return x.length > 0 && x.length === y.length && timingSafeEqual(x, y)
  }
  /** A form post: same origin and the session's CSRF token. */
  const formCsrfOk = (req, session, form) => sameOrigin(req) && tokenEq(form?.get('csrf'), session?.csrf)
  /** An API call that changes something: same origin and the CSRF token in X-Heirloom-CSRF. */
  const apiCsrfOk = (req, session) => sameOriginApi(req) && tokenEq(req.headers['x-heirloom-csrf'], session?.csrf)

  // ---- account pages (server/auth.js)
  const auth = createAuth({
    db, mailer, config, log,
    web: {
      cookies, html, redirect, limited, strikes, readForm, sameOrigin: (req) => sameOrigin(req), formCsrfOk: (req, s, f) => formCsrfOk(req, s, f),
      message, viewer, sessionSeconds: SESSION_S, query: (req) => new URL(req.url, 'http://x').searchParams,
      onDelete: (userID) => {
        ai.llm?.deleteUser(userID) // the day's request count of this person
        void media.flush().catch((e) => log.error(`heirloom: files of a deleted account: ${e.message}`)) // the scheduler retries
      },
    },
  })

  async function logout(req, res, session) {
    const form = await readForm(req)
    if (!session) return redirect(res, '/')
    if (!formCsrfOk(req, session, form)) return message(res, session, t('common.error_title'), t('common.page_expired'), 403)
    db.deleteSession(cookies.read(req))
    return redirect(res, '/', [cookies.clear(req)])
  }

  /** The footer's language picker, signed in: saved to the account (public/lang.js). */
  async function saveLanguage(req, res, session) {
    const form = await readForm(req)
    if (!form || !formCsrfOk(req, session, form)) return problemTo(res, 403, undefined, { saved: false })
    const language = String(form.get('language') || '')
    if (!CODES.includes(language)) return problemTo(res, 400, undefined, { saved: false })
    db.updateUser(session.sub, { language })
    return json(res, 200, { saved: true })
  }

  /** The foot's theme button, signed in (public/foot.js): light, dark or system. */
  async function saveTheme(req, res, session) {
    const form = await readForm(req)
    if (!form || !formCsrfOk(req, session, form)) return problemTo(res, 403, undefined, { saved: false })
    const theme = String(form.get('theme') || '')
    if (!['light', 'dark', 'system'].includes(theme)) return problemTo(res, 400, undefined, { saved: false })
    db.updateUser(session.sub, { theme: theme === 'system' ? null : theme })
    return json(res, 200, { saved: true, theme })
  }

  // ---- the storyteller's routes (no account), the family's and the organizer's (signed in)
  const routeContext = { flashes: FLASH, html, send, json, redirect, readForm, readJson, sameOrigin, apiCsrfOk, formCsrfOk, limited, cookies, pageViewer: (req, session) => viewer(session), errorAnswer, message, pageHeaders, t, signInHref: views.signInHref, mail: () => mailer.enabled }
  const guestRoutes = createGuestRoutes({ db, projects, emails, media, files, ai, ctx: routeContext, now, log })
  const readerRoutes = createReaderRoutes({ db, signer, family, book, media, files, ctx: routeContext })
  const appRoutes = createAppRoutes({ db, projects, adaptive, media, files, ai, family, book, publicUrl: PUBLIC_URL, maxProjects: config.maxProjects, ctx: routeContext, log, now })

  // ---- the landing page and the guide
  // The landing page for anyone: /about (English) and /<code>/about.
  const ABOUT = /^\/(?:([a-z]{2})\/)?about$/

  /** At `/` and `/<code>/`: signed out, the landing page; signed in, the app. At `/about`: the landing page for anyone. */
  function landing(req, res, url, session, { about = false } = {}) {
    if (!about && session) return send(res, 302, '', { Location: '/app', Vary: 'Cookie', 'Cache-Control': 'no-cache' })
    // Someone who picked another language in the footer and comes back to `/` gets that language's page.
    const picked = matchLanguage(cookieLanguage(req.headers.cookie)) || (session && matchLanguage(session.language || ''))
    const english = about ? url.pathname === '/about' : url.pathname === '/'
    if (english && picked && picked !== SOURCE) return send(res, 302, '', { Location: `${about ? views.aboutPath(picked) : landingPath(picked)}${url.search}`, Vary: 'Cookie' })
    const page = views.landingPage({ user: viewer(session), ai: ai.enabled(), files: files.enabled(), family: family.enabled(), book: book.enabled(), canSignUp: config.allowSignup || db.countUsers() === 0 })
    return html(res, 200, page, { 'Cache-Control': 'no-cache', Vary: 'Cookie' })
  }

  /** The User guide as a page, for anyone (it is not private), in the request's language. */
  const guide = (req, res, session) => html(res, 200, views.guidePage({ user: viewer(session), title: GUIDE_TITLES[currentLanguage()] || GUIDE_TITLES[SOURCE] }), { Vary: 'Cookie' })

  // ---- routes
  function languageOf(req, url, session) {
    const p = url.pathname
    const asked = ['/signin', '/signup'].includes(p) ? matchLanguage(url.searchParams.get('lang')) : null
    const about = ABOUT.exec(p)
    const address = about ? (about[1] ? addressLanguage(`/${about[1]}/`) : SOURCE) : addressLanguage(p) || (p === '/' ? SOURCE : null)
    return requestLanguage(req, { address: asked || address, language: session?.language })
  }

  async function handle(req, res, url, session) {
    const p = url.pathname
    const m = req.method
    const get = m === 'GET' || m === 'HEAD'

    if (p === '/healthz' && get) return send(res, 200, m === 'HEAD' ? '' : '{"status":"ok"}', { 'Content-Type': 'application/json' })
    if (STATIC[p] && get) {
      const f = STATIC[p]
      const cache = { ETag: f.etag, 'Cache-Control': 'no-cache' }
      if (req.headers['if-none-match'] === f.etag) return send(res, 304, '', cache)
      return send(res, 200, m === 'HEAD' ? '' : f.body, { 'Content-Type': f.type, ...cache })
    }
    if (storage?.handle(req, res, url)) return
    if (p === '/favicon.ico' && get) return send(res, 301, '', { Location: '/favicon.svg' })
    if (p === '/robots.txt' && get) return send(res, 200, 'User-agent: *\nDisallow: /\n', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' })
    if (await auth.handle(req, res, url, session)) return
    if (p === '/logout' && m === 'POST') return logout(req, res, session)
    if (p === '/guide' && get) return guide(req, res, session)

    if ((p === '/' || addressLanguage(p)) && get) return landing(req, res, url, session)
    const about = ABOUT.exec(p)
    if (about && get && (!about[1] || addressLanguage(`/${about[1]}/`))) return landing(req, res, url, session, { about: true })
    if (get && addressLanguage(`${p}/`)) return send(res, 301, '', { Location: `${p}/${url.search}` })

    if (await guestRoutes.handle(req, res, url)) return
    if (await readerRoutes.handle(req, res, url, session)) return
    if (await appRoutes.handle(req, res, url, session)) return

    if ((p === '/api/language' || p === '/api/theme') && m === 'POST') {
      if (!session) return problemTo(res, 401, undefined, { saved: false })
      return p === '/api/language' ? saveLanguage(req, res, session) : saveTheme(req, res, session)
    }
    if (p.startsWith('/api/')) {
      if (!get && !session) return problemTo(res, 401)
      return problemTo(res, 404)
    }
    if (!get) return sendProblem(res, 405, undefined, undefined, { headers: { Allow: 'GET, HEAD' } })
    return errorAnswer(req, res, session, 404)
  }

  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v)
    let session = null
    try { session = readSession(req) } catch (e) { log.error(e) }
    let url
    try { url = new URL(req.url, 'http://x') } catch { return send(res, 400, 'Bad request', { 'Content-Type': 'text/plain; charset=utf-8' }) }
    return withLanguage(languageOf(req, url, session), () => handle(req, res, url, session).catch((e) => {
      log.error(e)
      if (res.headersSent) return res.end()
      try { errorAnswer(req, res, session, 500) } catch (e2) { log.error(e2); send(res, 500, t('common.internal_error'), { 'Content-Type': 'text/plain; charset=utf-8' }) }
    }))
  })
  server.scheduler = scheduler
  return server
}
