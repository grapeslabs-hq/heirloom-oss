// The small pieces of the core loop: the question bank, the schedule in the storyteller's time zone, the word diff and the links.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { LANGS, THEME_PACKS, packIds, questionText, pickQuestion, touchesAvoided } from '../server/questions.js'
import { nextOccurrence, followingOccurrence, periodKey, validZone, localDate, zonedTime } from '../server/schedule-time.js'
import { wordDiff } from '../server/diff.js'
import { newToken, hashToken, find, issue, KINDS } from '../server/tokens.js'
import { openDb } from '../server/db.js'

const bank = (lang) => JSON.parse(fs.readFileSync(new URL(`../server/questions/${lang}.json`, import.meta.url), 'utf8'))

test('the question bank: every language has every question id, none empty, 16 in each of four packs and the open mix draws from all 64', () => {
  const en = bank('en')
  const ids = Object.keys(en)
  assert.ok(ids.length >= 40)
  assert.equal(ids.length, 64)
  assert.deepEqual(LANGS, ['en', 'es', 'fr', 'pt', 'it', 'de', 'sv', 'da', 'hi', 'pl'])
  for (const lang of LANGS) {
    const b = bank(lang)
    assert.deepEqual(Object.keys(b), ids, `${lang} has the same ids in the same order`)
    for (const id of ids) {
      assert.ok(typeof b[id] === 'string' && b[id].trim().length > 8, `${lang} ${id}`)
      assert.doesNotMatch(b[id], /[{}]|https?:|@/, `${lang} ${id} has no placeholder, link or address`)
      assert.ok(b[id].length <= 400, `${lang} ${id} fits in a subject and a page`)
      if (lang !== 'en') assert.notEqual(b[id], en[id], `${lang} ${id} is translated`)
    }
  }
  for (const pack of THEME_PACKS.filter((p) => p !== 'open')) assert.equal(packIds(pack).length, 16, pack)
  assert.equal(packIds('open').length, 64)
  assert.deepEqual(packIds('open').slice(0, 4), ['c01', 'f01', 'w01', 'r01'], 'one from each pack in turn')
})

test('the question bank: a project never repeats a question until the pack is used up, and then the oldest comes round again', () => {
  const used = []
  for (let i = 0; i < 16; i++) {
    const q = pickQuestion({ theme: 'recipes', lang: 'de', used })
    assert.ok(q.id.startsWith('r'))
    assert.ok(!used.includes(q.id))
    assert.equal(q.text, questionText(q.id, 'de'))
    used.push(q.id)
  }
  assert.equal(pickQuestion({ theme: 'recipes', lang: 'de', used }).id, used[0])
  assert.equal(pickQuestion({ theme: 'nope', lang: 'xx', used: [] }).id, 'c01', 'an unknown theme is the open mix, an unknown language English')
  assert.equal(questionText('c01', 'xx'), questionText('c01', 'en'))
  assert.equal(questionText('zzz', 'en'), null)
})

test('the question bank: topics to skip are respected (words of four letters or more, accents and case ignored)', () => {
  assert.equal(touchesAvoided('What is your earliest memory of school?', ['School days']), true)
  assert.equal(touchesAvoided('Where did you grow up?', ['the war', 'money']), false)
  assert.equal(touchesAvoided('Tell me about the Médecin', ['medecin']), true)
  assert.equal(touchesAvoided('Something', ['a', 'of']), false, 'short words match nothing')
  const q = pickQuestion({ theme: 'childhood', lang: 'en', used: [], avoid: ['earliest memory'] })
  assert.notEqual(q.id, 'c01')
  assert.ok(!touchesAvoided(q.text, ['earliest memory']))
})

test('the schedule: the preferred day and hour in the storyteller\'s zone, across a change of clocks', () => {
  // Sunday 2026-03-29 02:00 UTC is when Europe/Rome moves to summer time
  const rome = { tz: 'Europe/Rome', cadence: 'weekly', day: 0, hour: 10 }
  assert.equal(nextOccurrence({ ...rome, after: Date.UTC(2026, 2, 22, 12) }), Date.UTC(2026, 2, 29, 8), 'summer time: 10:00 is 08:00 UTC')
  assert.equal(nextOccurrence({ ...rome, after: Date.UTC(2026, 2, 15, 12) }), Date.UTC(2026, 2, 22, 9), 'winter time: 09:00 UTC')
  assert.equal(nextOccurrence({ ...rome, after: Date.UTC(2026, 2, 22, 9) }), Date.UTC(2026, 2, 29, 8), 'strictly after')
  assert.equal(nextOccurrence({ tz: 'America/Los_Angeles', cadence: 'weekly', day: 6, hour: 18, after: Date.UTC(2026, 0, 1) }), Date.UTC(2026, 0, 4, 2), 'Saturday 18:00 in Los Angeles is Sunday 02:00 UTC')
  assert.equal(nextOccurrence({ tz: 'Asia/Kolkata', cadence: 'monthly', day: 15, hour: 9, after: Date.UTC(2026, 0, 20) }), Date.UTC(2026, 1, 15, 3, 30), 'the half-hour zone')
  assert.equal(nextOccurrence({ tz: 'UTC', cadence: 'monthly', day: 28, hour: 8, after: Date.UTC(2026, 0, 28, 8) }), Date.UTC(2026, 1, 28, 8))
  assert.equal(localDate('Pacific/Auckland', Date.UTC(2026, 0, 1, 12)).d, 2, 'the local date can be tomorrow')
  assert.equal(periodKey('Europe/Rome', Date.UTC(2026, 11, 27, 9)), '2026-12-27')
  assert.equal(zonedTime('Europe/Rome', 2026, 12, 27, 10), Date.UTC(2026, 11, 27, 9))
})

test('the schedule: weekly, every two weeks, monthly; a late run moves on from now, not from the missed date', () => {
  const base = { timezone: 'Europe/Rome', cadence_day: 0, cadence_hour: 10 }
  const due = Date.UTC(2026, 0, 4, 9)
  assert.equal(followingOccurrence({ ...base, cadence: 'weekly' }, due, due), Date.UTC(2026, 0, 11, 9))
  assert.equal(followingOccurrence({ ...base, cadence: 'biweekly' }, due, due), Date.UTC(2026, 0, 18, 9))
  assert.equal(followingOccurrence({ ...base, cadence: 'monthly', cadence_day: 4 }, due, due), Date.UTC(2026, 1, 4, 9))
  assert.equal(followingOccurrence({ ...base, cadence: 'weekly' }, due, due + 40 * 86400e3 + 3600e3), Date.UTC(2026, 1, 22, 9), 'after a month of silence, about a week from now')
})

test('time zones: only names Intl knows', () => {
  for (const ok of ['UTC', 'Europe/Rome', 'America/Argentina/Buenos_Aires']) assert.equal(validZone(ok), true, ok)
  for (const bad of ['', 'Mars/Base', null, 'x'.repeat(100), 5]) assert.equal(validZone(bad), false, String(bad))
})

test('the word diff: what changed between the original and the edit, nothing more', () => {
  assert.deepEqual(wordDiff('same words', 'same words'), [{ text: 'same words', kind: 'same' }])
  const d = wordDiff('i went to roma', 'I went to Roma.')
  assert.equal(d.map((x) => x.text).filter((_, i) => d[i].kind !== 'added').join(''), 'i went to roma', 'the original is every same and removed part')
  assert.equal(d.filter((x) => x.kind !== 'removed').map((x) => x.text).join(''), 'I went to Roma.', 'the edit is every same and added part')
  assert.ok(d.some((x) => x.kind === 'removed') && d.some((x) => x.kind === 'added'))
  assert.equal(wordDiff('a '.repeat(3001), 'b'), null, 'too long: no marks')
  assert.deepEqual(wordDiff('', ''), [])
})

test('links: 43 random characters, hashed, found only by their own kind, until they expire or are revoked', () => {
  const a = newToken()
  assert.match(a, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(a, newToken())
  assert.match(hashToken(a), /^[0-9a-f]{64}$/)
  assert.deepEqual(Object.keys(KINDS), ['welcome', 'prompt', 'stop', 'digest', 'invite'])
  let now = 1000
  const db = openDb(':memory:', { now: () => now })
  db.projectCreate({ id: 'p1', owner_id: 'u', storyteller_name: 'A', storyteller_email: 'a@example.test', language: 'en', timezone: 'UTC', cadence: 'weekly', cadence_day: 0, cadence_hour: 10, theme_pack: 'open', status: 'awaiting' })
  const raw = issue(db, { project: 'p1', kind: 'welcome', now })
  assert.ok(find(db, raw, 'welcome'))
  assert.equal(find(db, raw, 'prompt', 'stop'), null, 'another kind of link does not open it')
  assert.equal(find(db, raw.slice(1), 'welcome'), null)
  assert.equal(find(db, undefined, 'welcome'), null)
  now += 31 * 86400e3
  assert.equal(find(db, raw, 'welcome'), null, 'a welcome link lives 30 days')
  const stop = issue(db, { project: 'p1', kind: 'stop', now })
  now += 3000 * 86400e3
  assert.ok(find(db, stop, 'stop'), 'a stop link has no end date')
  assert.equal(db.tokenRevoke('p1', ['stop']), 1)
  assert.equal(find(db, stop, 'stop'), null)
  db.projectDelete('p1', 'u')
  assert.equal(db.tokenCount('p1', 'stop'), 0, 'links go with the project')
  db.close()
})

test('the database: deleting a project removes its questions, stories, links and drafts', () => {
  const db = openDb(':memory:')
  db.projectCreate({ id: 'p1', owner_id: 'u', storyteller_name: 'A', storyteller_email: 'a@example.test', language: 'en', timezone: 'UTC', cadence: 'weekly', cadence_day: 0, cadence_hour: 10, theme_pack: 'open', status: 'active' })
  db.promptCreate({ id: 'q1', project_id: 'p1', source: 'bank', question_id: 'c01', question: 'Q?', period_key: '2026-01-01' })
  db.storyCreate({ id: 's1', prompt_id: 'q1', project_id: 'p1', text_original: 'x' })
  db.draftSet('q1', 'draft')
  const raw = issue(db, { project: 'p1', kind: 'prompt', prompt: 'q1' })
  assert.equal(db.promptCreate({ id: 'q2', project_id: 'p1', source: 'bank', question: 'again', period_key: '2026-01-01' }), false, 'one question per project and period')
  assert.equal(db.projectDelete('p1', 'someone else'), false)
  assert.equal(db.projectDelete('p1', 'u'), true)
  for (const x of [db.promptGet('q1'), db.storyGet('s1'), db.draftGet('q1'), find(db, raw, 'prompt')]) assert.equal(x, null)
  db.close()
})
