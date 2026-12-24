// Heirloom web server: family stories, one question at a time. Settings: .env.example.
import { log } from './lib/log.js' // first: it turns every console call into a JSON line
import fs from 'node:fs'
import path from 'node:path'
import { createApp, SESSION_COOKIE } from './app.js'
import { setupCode } from './auth.js'
import { loadEnvFile, readConfig } from './config.js'
import { openDb } from './db.js'
import { createFiles } from './files.js'
import { createMailer } from './mail.js'
import { createStorage } from './storage.js'
import { createLlm } from './lib/ai.js'
import * as net from './lib/net.js'
import { createSession } from './lib/session.js'

const logger = { ...log, log: log.info }
const fail = (msg) => { console.error(`heirloom: ${msg}`); process.exit(1) }

loadEnvFile()
let config
try { config = readConfig() } catch (e) { fail(e.message) }

fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 })
let db
try { db = openDb(path.join(config.dataDir, 'heirloom.db')) } catch (e) { fail(e.message) }
db.purgeSessions()
setInterval(() => db.purgeSessions(), 3600e3).unref()

const mailer = createMailer({ smtp: config.smtp, replyTo: config.replyTo })
if (!mailer.enabled) {
  console.warn('heirloom: SMTP_HOST is not set: no email is sent, so no question reaches a storyteller and no family member can be invited')
}

const storage = createStorage({
  dir: path.join(config.dataDir, 'files'),
  publicUrl: config.publicUrl,
  limitBytes: config.storageLimitMb * 1048576,
  maxFileBytes: config.maxFileMb * 1048576,
  usedBy: db.storedBytes,
})
const files = createFiles({ storage, enabled: config.filesEnabled, audioMaxMinutes: config.audioMaxMinutes })

let llm
try { llm = createLlm({ stateFile: path.join(config.dataDir, 'ai.json'), log: logger }) } catch (e) { fail(e.message) }
const ai = { llm, enabled: () => llm.enabled }

// Whose X-Forwarded-* to believe (TRUST_PROXY, resolved now and every minute) and the session cookie.
const session = createSession({ net, cookie: SESSION_COOKIE, maxAge: config.sessionDays * 86400, trustProxy: config.trustProxy })
await session.start()

const code = setupCode(db, config.dataDir)
const server = createApp({ db, mailer, config, session, storage, files, ai, log: logger })
// a large file over a slow line takes longer than Node's default of five minutes (headers still have to arrive in one)
server.requestTimeout = 3600e3

server.listen(config.port, config.host, () => {
  server.scheduler.start() // also deletes the files of what was removed
  log.info(`heirloom: listening on http://${config.host}:${config.port}/ for ${config.publicUrl} (mail ${mailer.enabled ? 'on' : 'off'}; files ${config.filesEnabled ? 'on' : 'off'}; AI ${llm.enabled ? 'on' : 'off'})`, { event: 'app.started', port: config.port })
  if (code) log.info(`heirloom: no account yet. Open ${config.publicUrl}/signup and use the setup code ${code}`, { event: 'app.setup' })
})

let stopping = false
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    if (stopping) return
    stopping = true
    log.info(`heirloom: ${sig}, shutting down`, { event: 'app.stopping', signal: sig })
    server.scheduler.stop()
    server.close(() => { db.close(); process.exit(0) })
    server.closeIdleConnections?.()
    setTimeout(() => process.exit(0), 5000).unref()
  })
}
