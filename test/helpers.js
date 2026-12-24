// Test helpers: the app with an in-memory database, a mailer that records instead of sending, the real file store in a
// temporary folder, the real AI client over a fake model server, and a clock the test moves. Nothing here is a real key
// or a real address.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { createApp, SESSION_COOKIE } from '../server/app.js'
import { setupCode } from '../server/auth.js'
import { openDb } from '../server/db.js'
import { createFiles } from '../server/files.js'
import { createLlm } from '../server/lib/ai.js'
import * as net from '../server/lib/net.js'
import { createSession } from '../server/lib/session.js'
import { createStorage } from '../server/storage.js'

export const DAY = 86_400_000

export const PERSON = { id: '1001', name: 'Olive', email: 'olive@example.test' }
export const OTHER = { id: '2002', name: 'Sam', email: 'sam@example.test' }

/** What a browser adds to a form post from one of Heirloom's own pages (server/lib/session.js createCsrfCheck reads it). */
export const SAME_ORIGIN = Object.freeze({ 'sec-fetch-site': 'same-origin' })

/** Records each message. `status` is what it answers next: 'sent', 'failed', 'retry'; `enabled: false` is a server without mail. */
export function fakeMailer({ enabled = true } = {}) {
  const m = {
    enabled, status: enabled ? 'sent' : 'skipped', sent: [],
    async send(message) { m.sent.push(message); return { status: m.status } },
    /** The messages to an address. */
    to: (email) => m.sent.filter((x) => x.to === email),
  }
  return m
}

/**
 * The AI as the app uses it: server/lib/ai.js over a fake model server. `answer(body)` gives the JSON value the model
 * answers with (or a Response of its own); `calls` holds every request body.
 */
export function fakeAi({ answer, perPerson, total, now } = {}) {
  const fake = { calls: [], answer }
  fake.llm = createLlm({
    url: 'https://ai.test/v1', model: 'test-model', key: '', perPerson, total, ...(now ? { now } : {}), log: { warn() {} },
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body)
      fake.calls.push(body)
      const a = fake.answer ? fake.answer(body) : new Response('', { status: 500 })
      return a instanceof Response ? a : new Response(JSON.stringify({ id: 'r1', choices: [{ message: { content: JSON.stringify(a) } }] }), { status: 200 })
    },
  })
  fake.enabled = () => fake.llm.enabled
  return fake
}

/** The first address of one of Heirloom's links in an email text: /s/<link>, /stop/<link>, ... (the path, without the origin). */
export const linkIn = (text, kind = 's') => new RegExp(`/${kind}/[A-Za-z0-9_-]{43}`).exec(text)?.[0] ?? null

/** A form post body for a new project, with the fields every test starts from. */
export const projectForm = (over = {}) => ({
  name: 'Nonna Rosa', relationship: 'my grandmother', email: 'rosa@example.test', language: 'it', timezone: 'Europe/Rome',
  cadence: 'weekly', day: '0', monthday: '1', hour: '10', theme: 'open', avoid: 'the divorce', note: 'I would love to save your stories for Maya.', ...over,
})

/**
 * `settings`: anything of readConfig() (allowSignup, filesEnabled, maxFileMb, storageLimitMb, familyEnabled,
 * bookEnabled, maxProjects); `ai`: fakeAi(); `dataDir`: keep the files and the setup code there.
 */
export async function start({ mailer = fakeMailer(), ai, onServer = false, trustProxy = false, dbFile = ':memory:', dataDir = null, settings = {}, bodyMs } = {}) {
  const clock = { now: Date.UTC(2026, 0, 1) }
  const now = () => clock.now
  const logs = []
  const events = [] // the `event` of each line that has one
  const line = (m, fields) => { logs.push(String(m?.stack || m)); if (fields?.event) events.push(fields.event) }
  const log = { log: line, info: line, warn: line, error: (m, f) => { line(m, f); if (process.env.TEST_LOG) process.stderr.write(`${m?.stack || m}\n`) } }
  const dir = dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'heirloom-test-'))
  const db = openDb(dbFile, { now })
  const config = {
    publicUrl: 'http://127.0.0.1', dataDir: dir, sessionDays: 14, allowSignup: false, filesEnabled: true, maxFileMb: 5,
    storageLimitMb: 20, audioMaxMinutes: 10, familyEnabled: true, bookEnabled: true, maxProjects: 10, ...settings,
  }
  const storage = createStorage({ dir: path.join(dir, 'files'), publicUrl: config.publicUrl, limitBytes: config.storageLimitMb * 1048576, maxFileBytes: config.maxFileMb * 1048576, usedBy: db.storedBytes, now })
  const files = createFiles({ storage, enabled: config.filesEnabled, audioMaxMinutes: config.audioMaxMinutes })
  const code = setupCode(db, dir)
  const server = createApp({
    db, mailer, config, log, now, storage, files, ...(ai ? { ai } : {}), ...(bodyMs ? { bodyMs } : {}),
    // onServer: APP_ENV production (cookies __Host- and Secure); trustProxy: every caller is the proxy
    session: createSession({ net, cookie: SESSION_COOKIE, appEnv: onServer ? 'production' : '', trustProxy: trustProxy ? 'always' : 'never' }),
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  return {
    db, mailer, logs, log, events, base, clock, storage, files, config, dataDir: dir, code, scheduler: server.scheduler,
    advance: (ms) => { clock.now += ms },
    close: () => new Promise((r) => { server.close(() => { if (!dataDir) fs.rmSync(dir, { recursive: true, force: true }); r() }); server.closeAllConnections?.() }),
    req: (p, opts = {}) => fetch(base + p, { redirect: 'manual', ...opts }),
  }
}

export const cookieHeader = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='))

/** A form post as a browser with no account sends it. */
export const form = (t, p, fields, headers = {}) => t.req(p, {
  method: 'POST', headers: { ...SAME_ORIGIN, 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields).toString(),
})

/** A browser with no account: a storyteller or a relative opening the links of their emails. */
export const guest = (t) => ({
  get: (p, headers = {}) => t.req(p, { headers }),
  post: (p, fields) => form(t, p, fields),
  json: (p, body) => t.req(p, { method: 'POST', headers: { ...SAME_ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})

/**
 * Signs `identity` in (creating their account the first time) without going through the password form, which
 * test/auth.test.js covers; returns a browser-like helper with its session.
 */
export async function signIn(t, identity = PERSON) {
  if (!t.db.user(identity.id)) t.db.createUser({ id: identity.id, email: identity.email, name: identity.name, password: 'none', verified: true })
  const csrf = randomBytes(24).toString('base64url')
  const sid = t.db.createSession({ sub: identity.id, csrf }, 14 * DAY)
  const cookie = `heirloom_sid=${sid}`
  return {
    cookie, csrf,
    get: (p, headers = {}) => t.req(p, { headers: { cookie, ...headers } }),
    post: (p, fields, headers = {}) => form(t, p, fields, { cookie, ...headers }),
  }
}

/** The organizer creates a storyteller; answers its id and where the browser was sent. */
export async function createProject(me, over = {}) {
  const r = await me.post('/app/projects', { csrf: me.csrf, ...projectForm(over) })
  if (r.status !== 303) throw new Error(`no project: ${r.status} ${await r.text()}`)
  const location = r.headers.get('location')
  return { id: /\/app\/p\/([^?]+)/.exec(location)[1], location }
}

/** Where a redirect says what happened: ?done=<this>. */
export const flashOf = (res) => new URL(res.headers.get('location'), 'http://x').searchParams.get('done')

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** The bytes of one upload, sent where the app says, as public/uploader.js does; returns the answer to the PUT. */
export const put = (t, uploadURL, bytes, headers = {}) => {
  const u = new URL(uploadURL)
  return t.req(u.pathname + u.search, { method: 'PUT', headers: { 'content-type': 'application/octet-stream', ...headers }, body: bytes })
}
