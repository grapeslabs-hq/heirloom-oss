// server/db.js: the schema, sessions and account links (only their hashes are stored), and deleting an account.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { openDb, SCHEMA_VERSION } from '../server/db.js'

const look = (file, fn) => { const raw = new DatabaseSync(file); try { return fn(raw) } finally { raw.close() } }
const scratch = (fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'heirloom-db-'))
  try { fn(join(dir, 'heirloom.db')) } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('a new database is at the current schema version, opening it again keeps it, and a newer one is refused', () => scratch((file) => {
  const a = openDb(file)
  assert.equal(a.schemaVersion(), SCHEMA_VERSION)
  a.createUser({ id: '1', email: 'olive@example.test', name: 'Olive' })
  a.close()
  const b = openDb(file)
  assert.equal(b.schemaVersion(), SCHEMA_VERSION)
  assert.equal(b.user('1').name, 'Olive')
  b.close()
  look(file, (raw) => raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`))
  assert.throws(() => openDb(file), /newer Heirloom/)
}))

test('one account for each address, whatever its capitals', () => {
  const db = openDb(':memory:')
  db.createUser({ email: 'olive@example.test', name: 'Olive' })
  assert.ok(db.userByEmail('OLIVE@example.test'))
  assert.throws(() => db.createUser({ email: 'Olive@Example.test', name: 'Other' }), /UNIQUE/)
  db.close()
})

test('sessions and account links: only a hash is stored, and they expire', () => scratch((file) => {
  let t = 1000
  const db = openDb(file, { now: () => t })
  db.createUser({ id: 'u', email: 'olive@example.test', name: 'Olive' })
  const sid = db.createSession({ sub: 'u', csrf: 'c' }, 5000)
  const link = db.createToken('u', 'reset', 5000)
  const stored = look(file, (raw) => JSON.stringify([raw.prepare('SELECT * FROM sessions').all(), raw.prepare('SELECT * FROM user_tokens').all()]))
  for (const secret of [sid, link]) {
    assert.ok(!stored.includes(secret))
    assert.ok(stored.includes(createHash('sha256').update(secret).digest('hex')) || stored.includes(createHash('sha256').update(secret).digest('base64url')))
  }
  assert.equal(db.getSession(sid).sub, 'u')
  assert.equal(db.tokenUser(link, 'reset').id, 'u')
  assert.equal(db.tokenUser(link, 'verify'), null)
  t = 7000
  assert.equal(db.getSession(sid), null)
  assert.equal(db.tokenUser(link, 'reset'), null)
  db.close()
}))

test('deleting a person removes their account, sessions and storytellers, and nobody else\'s', () => {
  const db = openDb(':memory:')
  for (const id of ['1', '2']) {
    db.createUser({ id, email: `${id}@example.test`, name: id })
    db.projectCreate({ id: `p${id}`, owner_id: id, storyteller_name: 'A', storyteller_email: 'a@example.test', language: 'en', timezone: 'UTC', cadence: 'weekly', cadence_day: 0, cadence_hour: 10, theme_pack: 'open', status: 'active' })
  }
  const mine = db.createSession({ sub: '1' }, 9999)
  const other = db.createSession({ sub: '2' }, 9999)
  assert.deepEqual(db.deletePerson('1'), { users: 1, sessions: 1, projects: 1 })
  assert.equal(db.getSession(mine), null)
  assert.ok(db.getSession(other))
  assert.equal(db.projectGet('p1'), null)
  assert.ok(db.projectGet('p2'))
  assert.deepEqual(db.deletePerson('1'), { users: 0, sessions: 0, projects: 0 })
  db.close()
})
