// Voice memos and photos (server/media.js, server/storage.js): the storyteller adds them on the answer page, they are kept
// on this server's disk behind signed addresses that expire, and every way a file goes away removes its bytes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { start, signIn, guest, createProject, fakeMailer, linkIn, put, sha256, DAY, PERSON, OTHER } from './helpers.js'
import { createStorage } from '../server/storage.js'

/** A storyteller who said yes and has the first question open: { t, me, g, id, q }. */
async function world(options = {}) {
  const t = await start({ mailer: fakeMailer(), ...options })
  const me = await signIn(t, PERSON)
  const g = guest(t)
  const { id } = await createProject(me)
  const q = (await g.post(linkIn(t.mailer.sent.at(-1).text, 's'), { action: 'confirm', when: 'now' })).headers.get('location')
  return { t, me, g, id, q }
}

const photo = (bytes, over = {}) => ({ kind: 'photo', contentType: 'image/jpeg', size: bytes.length, sha256: sha256(bytes), ...over })
/** Reserve, send, complete: the whole upload of one photo. Returns its id. */
async function upload(w, bytes, over = {}) {
  const r = await w.g.json(`${w.q}/media`, photo(bytes, over))
  assert.equal(r.status, 200, await r.clone().text())
  const { id, uploadURL } = await r.json()
  assert.equal((await put(w.t, uploadURL, bytes)).status, 200)
  assert.equal((await w.g.json(`${w.q}/media/${id}/complete`, {})).status, 200)
  return id
}
const stored = (t) => fs.readdirSync(path.join(t.dataDir, 'files'))
const local = (t, url) => { const u = new URL(url); return t.req(u.pathname + u.search) }

test('a photo goes up and comes down again, byte for byte, as a download that can run nothing', async () => {
  const w = await world()
  try {
    const page = await w.g.get(w.q)
    assert.match(await page.clone().text(), /data-add/)
    assert.match(page.headers.get('content-security-policy'), /connect-src 'self'/)
    assert.equal(page.headers.get('permissions-policy'), 'camera=(), microphone=(self), geolocation=(), payment=()')
    const bytes = randomBytes(3000)
    const id = await upload(w, bytes)
    assert.equal(stored(w.t).length, 1)
    assert.equal(w.t.db.storedBytes(PERSON.id), 3000, 'it counts for the organizer')
    const link = await (await w.g.json(`${w.q}/media/${id}/link`, {})).json()
    const got = await local(w.t, link.url)
    assert.equal(got.status, 200)
    assert.deepEqual(Buffer.from(await got.arrayBuffer()), bytes)
    assert.equal(got.headers.get('content-type'), 'image/jpeg')
    assert.equal(got.headers.get('content-disposition'), 'attachment')
    assert.equal(got.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(got.headers.get('content-security-policy'), "default-src 'none'; sandbox")
  } finally { await w.t.close() }
})

test('an address works only as it was signed and only for a while; another account never gets one', async () => {
  const w = await world()
  try {
    const bytes = randomBytes(500)
    const id = await upload(w, bytes)
    const { url } = await (await w.g.json(`${w.q}/media/${id}/link`, {})).json()
    for (const bad of [url.replace(/sig=[^&]{4}/, 'sig=AAAA'), url.replace('type=image%2Fjpeg', 'type=text%2Fhtml'), url.replace(/exp=\d+/, 'exp=9999999999999'), url.split('?')[0]]) {
      assert.equal((await local(w.t, bad)).status, 403, bad)
    }
    // a download address cannot upload
    assert.equal((await put(w.t, url, bytes)).status, 405)
    w.t.advance(6 * 60e3)
    assert.equal((await local(w.t, url)).status, 403, 'five minutes')
    const sam = await signIn(w.t, OTHER)
    const story = `/app/p/${w.id}/s/abcdefgh`
    assert.equal((await sam.get(`/app/p/${w.id}/media/${id}`)).status, 404)
    assert.equal((await sam.get(`${story}/media/${id}`)).status, 404)
  } finally { await w.t.close() }
})

test('types, sizes, counts and space are checked; bytes that are not what was announced are thrown away', async () => {
  const w = await world({ settings: { maxFileMb: 1, storageLimitMb: 2 } })
  try {
    const bytes = randomBytes(100)
    const refused = async (body, error) => {
      const r = await w.g.json(`${w.q}/media`, body)
      assert.equal((await r.json()).error, error, JSON.stringify(body).slice(0, 100))
    }
    await refused(photo(bytes, { contentType: 'text/html' }), 'type')
    await refused(photo(bytes, { contentType: 'image/svg+xml' }), 'type')
    await refused(photo(bytes, { size: 2 * 1048576 }), 'size')
    await refused(photo(bytes, { sha256: 'no' }), 'size')
    await refused({ kind: 'audio', contentType: 'audio/webm', size: 10, sha256: sha256(bytes), seconds: 11 * 60 }, 'seconds')
    // other bytes than announced: the length is refused at once, other content at the end
    const one = await (await w.g.json(`${w.q}/media`, photo(bytes))).json()
    assert.equal((await put(w.t, one.uploadURL, randomBytes(101))).status, 400)
    assert.equal((await put(w.t, one.uploadURL, randomBytes(100))).status, 200)
    assert.equal((await (await w.g.json(`${w.q}/media/${one.id}/complete`, {})).json()).error, 'type')
    assert.deepEqual(stored(w.t), [])
    // five photos for one answer
    for (let i = 0; i < 5; i++) await upload(w, randomBytes(100))
    await refused(photo(bytes), 'count')
    // the organizer's space, counting what is promised and not yet there
    const big = { kind: 'audio', contentType: 'audio/webm', size: 1048576, sha256: sha256(bytes), seconds: 5 }
    assert.equal((await w.g.json(`${w.q}/media`, big)).status, 200)
    const other = await createProject(w.me, { name: 'Gino', email: 'gino@example.test' })
    const q = (await w.g.post(linkIn(w.t.mailer.to('gino@example.test')[0].text, 's'), { action: 'confirm', when: 'now' })).headers.get('location')
    const full = await w.g.json(`${q}/media`, big)
    assert.equal((await full.json()).error, 'quota')
    assert.ok(w.t.db.projectGet(other.id).storage_full_at)
    assert.match(await (await w.me.get(`/app/p/${other.id}`)).text(), /flash-error/)
    // the words still go through
    assert.equal((await w.g.post(q, { action: 'answer', text: 'Solo parole.' })).status, 200)
  } finally { await w.t.close() }
})

test('a link whose answer is closed cannot add files', async () => {
  const w = await world()
  try {
    await w.g.post(w.q, { action: 'answer', text: 'Fatto.' })
    assert.equal((await w.g.json(`${w.q}/media`, photo(randomBytes(10)))).status, 200, 'inside the 48 hours')
    w.t.advance(3 * DAY)
    assert.equal((await w.g.json(`${w.q}/media`, photo(randomBytes(10)))).status, 404)
  } finally { await w.t.close() }
})

test('files are still deleted after a run that had nothing to delete', async () => {
  const w = await world()
  try {
    await w.t.scheduler.run() // nothing to delete
    await upload(w, randomBytes(100))
    await w.me.post(`/app/p/${w.id}/delete`, { csrf: w.me.csrf, confirm: 'yes' })
    assert.deepEqual(stored(w.t), [])
  } finally { await w.t.close() }
})

test('every way a file goes away removes its bytes: the storyteller, the story, the storyteller\'s project, the account', async () => {
  const w = await world()
  try {
    const first = await upload(w, randomBytes(100))
    await upload(w, randomBytes(100))
    assert.equal(stored(w.t).length, 2)
    assert.equal((await w.g.json(`${w.q}/media/${first}/remove`, {})).status, 200)
    assert.equal(stored(w.t).length, 1)
    await w.g.post(w.q, { action: 'answer', text: 'Con una foto.' })
    const story = w.t.db.storiesOf(w.id)[0]
    await w.me.post(`/app/p/${w.id}/s/${story.id}/delete`, { csrf: w.me.csrf, confirm: 'yes' })
    await w.t.scheduler.run()
    assert.deepEqual(stored(w.t), [], 'with the story')
    // with the project
    const second = await createProject(w.me, { name: 'Gino', email: 'gino@example.test' })
    const q = (await w.g.post(linkIn(w.t.mailer.to('gino@example.test')[0].text, 's'), { action: 'confirm', when: 'now' })).headers.get('location')
    await upload({ ...w, q }, randomBytes(100))
    await w.me.post(`/app/p/${second.id}/delete`, { csrf: w.me.csrf, confirm: 'yes' })
    await w.t.scheduler.run()
    assert.deepEqual(stored(w.t), [], 'with the project')
    // with the account
    await createProject(w.me, { name: 'Ada', email: 'ada@example.test' })
    const q3 = (await w.g.post(linkIn(w.t.mailer.to('ada@example.test')[0].text, 's'), { action: 'confirm', when: 'now' })).headers.get('location')
    await upload({ ...w, q: q3 }, randomBytes(100))
    w.t.db.deletePerson(PERSON.id)
    await w.t.scheduler.run()
    assert.deepEqual(stored(w.t), [], 'with the account')
  } finally { await w.t.close() }
})

test('with FILES_ENABLED=false nothing can be added and the page offers nothing', async () => {
  const w = await world({ settings: { filesEnabled: false } })
  try {
    const page = await (await w.g.get(w.q)).text()
    assert.doesNotMatch(page, /data-add/)
    assert.equal((await w.g.json(`${w.q}/media`, photo(randomBytes(10)))).status, 503)
  } finally { await w.t.close() }
})

test('uploads that a restart interrupted are cleared when the server starts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heirloom-files-'))
  try {
    fs.writeFileSync(path.join(dir, 'abc.part'), 'half')
    fs.writeFileSync(path.join(dir, 'whole'), 'kept')
    createStorage({ dir, publicUrl: 'http://127.0.0.1', limitBytes: 1, maxFileBytes: 1, usedBy: () => 0 })
    assert.deepEqual(fs.readdirSync(dir), ['whole'])
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('the link of one question does not open the files of another answer', async () => {
  const w = await world()
  try {
    const first = await upload(w, randomBytes(200))
    await w.g.post(w.q, { action: 'answer', text: 'The first one.' })
    w.t.advance(8 * DAY)
    await w.t.scheduler.run()
    const other = linkIn(w.t.mailer.to('rosa@example.test').at(-1).text, 's')
    assert.notEqual(other, w.q.split('?')[0])
    assert.equal((await w.g.json(`${other}/media/${first}/link`, {})).status, 404)
    assert.equal((await w.g.get(`${other}/media/${first}`)).status, 404)
  } finally { await w.t.close() }
})
