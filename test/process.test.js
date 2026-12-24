// The process itself (server/index.js): it starts with no settings at all, says how to make the first account, logs JSON
// lines, stops on SIGTERM, and refuses a setting that is wrong.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadEnvFile, readConfig } from '../server/config.js'

const entry = fileURLToPath(new URL('../server/index.js', import.meta.url))
const freePort = () => new Promise((r) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)) }) })
/** The environment of a child: this one without any setting of Heirloom. */
const clean = (dir, extra) => ({ PATH: process.env.PATH, HEIRLOOM_ENV_FILE: join(dir, 'none'), DATA_DIR: dir, HOST: '127.0.0.1', ...extra })

test('it starts with only a data folder, prints the setup code, and stops cleanly on SIGTERM', async () => {
  const port = await freePort()
  const dir = mkdtempSync(join(tmpdir(), 'heirloom-process-'))
  const child = spawn(process.execPath, [entry], { env: clean(dir, { PORT: String(port) }), stdio: ['ignore', 'pipe', 'pipe'] })
  const out = []
  createInterface({ input: child.stdout }).on('line', (l) => out.push(l))
  const err = []
  createInterface({ input: child.stderr }).on('line', (l) => err.push(l))
  try {
    const deadline = Date.now() + 10_000
    while (!out.some((l) => l.includes('app.setup')) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50))
    const started = JSON.parse(out.find((l) => l.includes('app.started')))
    assert.match(started.msg, /mail off; files on; AI off/)
    const code = readFileSync(join(dir, 'setup-code'), 'utf8').trim()
    assert.ok(out.find((l) => l.includes('app.setup')).includes(code))
    assert.ok(err.concat(out).some((l) => l.includes('SMTP_HOST is not set')), 'it says that no email is sent')
    assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status, 200)
    child.kill('SIGTERM')
    const [exit] = await once(child, 'exit')
    assert.equal(exit, 0)
    for (const line of out) assert.ok(JSON.parse(line).level, line)
  } finally {
    child.kill('SIGKILL')
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a wrong setting stops the start and names itself', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heirloom-process-'))
  try {
    for (const [extra, words] of [[{ PUBLIC_URL: 'http://heirloom.example.org' }, /PUBLIC_URL must use https/], [{ APP_ENV: 'production' }, /PUBLIC_URL is not set/], [{ AI_BASE_URL: 'not an address', AI_MODEL: 'm' }, /AI_BASE_URL/]]) {
      const child = spawn(process.execPath, [entry], { env: clean(dir, { PORT: '0', ...extra }), stdio: ['ignore', 'pipe', 'pipe'] })
      let said = ''
      child.stderr.on('data', (d) => { said += d })
      child.stdout.on('data', (d) => { said += d })
      const [exit] = await once(child, 'close')
      assert.equal(exit, 1, said)
      assert.match(said, words)
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the settings: defaults, what is checked, and a .env file that never overrides the environment', () => {
  const c = readConfig({})
  assert.equal(c.allowSignup, false)
  assert.equal(c.publicUrl, 'http://localhost:3000')
  assert.deepEqual([c.filesEnabled, c.familyEnabled, c.bookEnabled, c.maxProjects, c.smtp], [true, true, true, 10, null])
  for (const bad of [{ PORT: 'x' }, { ALLOW_SIGNUP: 'maybe' }, { MAX_PROJECTS: '0' }, { AUDIO_MAX_MINUTES: '61' }, { PUBLIC_URL: 'https://x.example.org/sub' }, { SMTP_HOST: 'mail.example.org' }]) {
    assert.throws(() => readConfig(bad), new RegExp(Object.keys(bad)[0] === 'SMTP_HOST' ? 'MAIL_FROM' : Object.keys(bad)[0]))
  }
  assert.equal(readConfig({ SMTP_HOST: 'mail.example.org', MAIL_FROM: 'h@example.org' }).smtp.requireTls, true)
  const env = { PORT: '1' }
  loadEnvFile(fileURLToPath(new URL('../.env.example', import.meta.url)), env)
  assert.equal(env.PORT, '1')
  assert.equal(env.ALLOW_SIGNUP, 'false')
  assert.doesNotThrow(() => readConfig(env), '.env.example as it is, is valid')
})
