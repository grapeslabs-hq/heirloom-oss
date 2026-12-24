// The backup copy (server/backup.js): a consistent SQLite file with the same rows, and no leftover file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openDb } from '../server/db.js'
import { backupTo } from '../server/backup.js'

test('backupTo writes a copy that opens and holds the same accounts, and leaves nothing behind', () => {
  const dir = mkdtempSync(join(tmpdir(), 'heirloom-backup-'))
  try {
    const file = join(dir, 'heirloom.db')
    const db = openDb(file)
    db.createUser({ id: '1001', email: 'olive@example.test', name: 'Olive' })
    const out = join(dir, 'copy.sqlite')
    backupTo(file, out)
    db.close()
    const copy = new DatabaseSync(out, { readOnly: true })
    assert.deepEqual(copy.prepare('SELECT id FROM users').all().map((r) => r.id), ['1001'])
    copy.close()
    assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith('.backup-')), [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
