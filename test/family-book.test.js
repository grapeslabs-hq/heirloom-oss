// Family Circle (the read link, invited family, notes, suggested questions), Book Studio with its audio QR codes, the
// exports and In Memoriam. Through the real request handler, with the real file store.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { start, signIn, guest, createProject, flashOf, linkIn, put, sha256, fakeMailer, DAY, PERSON, OTHER } from './helpers.js'
import { createSigner } from '../server/signed.js'
import { qrSvg } from '../server/qr.js'
import { newId } from '../server/db.js'

/** A storyteller who said yes and answered the first question with words, a photo and a voice memo. */
async function world(options = {}) {
  const t = await start({ mailer: fakeMailer(), ...options })
  const me = await signIn(t, PERSON)
  const g = guest(t)
  const { id } = await createProject(me)
  const q = (await g.post(linkIn(t.mailer.sent.at(-1).text, 's'), { action: 'confirm', when: 'now' })).headers.get('location')
  const add = async (kind, contentType) => {
    const bytes = randomBytes(200)
    const r = await (await g.json(`${q}/media`, { kind, contentType, size: bytes.length, sha256: sha256(bytes), seconds: 75 })).json()
    await put(t, r.uploadURL, bytes)
    await g.json(`${q}/media/${r.id}/complete`, {})
    return t.db.mediaGet(r.id)
  }
  const photo = options.settings?.filesEnabled === false ? null : await add('photo', 'image/jpeg')
  const memo = options.settings?.filesEnabled === false ? null : await add('audio', 'audio/mp4')
  await g.post(q, { action: 'answer', text: 'Eravamo poveri ma felici.' })
  const story = t.db.storiesOf(id)[0]
  const post = (p, fields = {}) => me.post(`/app/p/${id}${p}`, { csrf: me.csrf, ...fields })
  const get = (p) => me.get(`/app/p/${id}${p}`)
  return { t, me, g, id, q, story, photo, memo, post, get, signer: createSigner(t.db) }
}

const invite = async (w, name = 'Zia Lucia', email = 'lucia@example.test') => {
  assert.equal(flashOf(await w.post('/family/invite', { name, email })), 'family_invited')
  return /\/invite\/[A-Za-z0-9_-]{43}/.exec(w.t.mailer.to(email)[0].text)[0]
}

test('the read link: made, read with no account, rotated and switched off', async () => {
  const w = await world()
  try {
    assert.equal(flashOf(await w.post('/family/link', { mode: 'on' })), 'family_link_on')
    const address = async () => /value="http:\/\/127\.0\.0\.1(\/f\/[A-Za-z0-9_-]{43})"/.exec(await (await w.get('/family')).text())[1]
    const first = await address()
    const read = await w.g.get(first)
    assert.equal(read.status, 200)
    assert.equal(read.headers.get('cache-control'), 'no-store')
    assert.equal(read.headers.get('x-robots-tag'), 'noindex')
    const body = await read.text()
    assert.match(body, /Eravamo poveri ma felici\./)
    assert.doesNotMatch(body, /\/app\/|csrf/, 'no way into the app')
    const file = await w.g.get(`${first}/media/${w.memo.id}`)
    assert.equal(file.status, 302)
    const bytes = new URL(file.headers.get('location'))
    assert.equal((await w.t.req(bytes.pathname + bytes.search)).status, 200)
    assert.equal((await w.g.get(`${first}/media/${newId()}`)).status, 404)
    assert.equal(flashOf(await w.post('/family/link', { mode: 'rotate' })), 'family_link_rotated')
    assert.equal((await w.g.get(first)).status, 404, 'the old link stops at once')
    const second = await address()
    assert.notEqual(second, first)
    await w.post('/family/link', { mode: 'off' })
    assert.equal((await w.g.get(second)).status, 404)
    assert.equal((await w.g.post(second, {})).status, 405)
    assert.equal((await w.g.get(`/f/${'x'.repeat(43)}`)).status, 404)
    assert.equal((await (await w.t.req('/robots.txt')).text()), 'User-agent: *\nDisallow: /\n')
  } finally { await w.t.close() }
})

test('a family member reads, leaves a Love and a note, and suggests a question that waits for the organizer', async () => {
  const w = await world()
  try {
    const link = await invite(w)
    const aunt = await signIn(w.t, OTHER)
    assert.equal((await aunt.get(link)).headers.get('location'), `/app/shared/${w.id}`)
    const say = (action, fields) => aunt.post(`/app/shared/${w.id}/${action}`, { csrf: aunt.csrf, ...fields })
    const shared = async () => (await aunt.get(`/app/shared/${w.id}`)).text()
    assert.equal((await aunt.post(`/app/shared/${w.id}/love`, { csrf: 'wrong', story: w.story.id })).status, 403)
    assert.equal((await say('love', { story: w.story.id })).status, 303)
    assert.match(await shared(), /Loved by 1/)
    assert.equal(flashOf(await say('note', { story: w.story.id, text: 'Che bella storia, nonna!' })), 'noted')
    assert.equal(flashOf(await say('note', { story: w.story.id, text: 'guarda https://example.test/x' })), 'failed')
    assert.match(await shared(), /Che bella storia, nonna!/)
    assert.equal(flashOf(await say('suggest', { text: 'Come vi siete conosciuti?' })), 'failed', 'off until the organizer turns it on')
    await w.post('/family/suggestions', { set: '1', on: '1' })
    assert.equal(flashOf(await say('suggest', { text: 'Come vi siete conosciuti?' })), 'suggested')
    assert.notEqual(w.t.db.promptQueued(w.id)?.question, 'Come vi siete conosciuti?', 'nothing is queued before the approval')
    const sid = w.t.db.suggestionsOf(w.id)[0].id
    const before = w.t.mailer.to('rosa@example.test').length
    assert.equal(flashOf(await w.post('/family/suggestion', { id: sid, decision: 'approve' })), 'suggestion_used')
    assert.equal(w.t.db.promptQueued(w.id).question, 'Come vi siete conosciuti?')
    assert.equal(w.t.mailer.to('rosa@example.test').length, before, 'the usual schedule sends it')
    // a removed member loses the stories; the invitation is dead
    await w.post('/family/remove', { member: w.t.db.membersOf(w.id)[0].id })
    assert.equal((await aunt.get(`/app/shared/${w.id}`)).status, 404)
    assert.equal((await aunt.get(link)).status, 404)
    assert.equal(w.t.db.notesOfStory(w.story.id).length, 0, 'their notes go with them')
  } finally { await w.t.close() }
})

test('an account sends at most 20 emails to other people a day', async () => {
  const w = await world()
  try {
    for (let i = 0; i < 30; i++) w.t.db.noteSend(PERSON.id)
    assert.equal(flashOf(await w.post('/family/invite', { name: 'Zia', email: 'zia@example.test' })), 'family_invite_wait')
    assert.equal(w.t.mailer.to('zia@example.test').length, 0)
    w.t.advance(DAY + 1)
    const me = await signIn(w.t, PERSON)
    assert.equal(flashOf(await me.post(`/app/p/${w.id}/family/invite`, { csrf: me.csrf, name: 'Zia', email: 'zia@example.test' })), 'family_invited')
  } finally { await w.t.close() }
})

test('with FAMILY_ENABLED=false and BOOK_ENABLED=false nothing new is made and nothing offers it', async () => {
  const w = await world({ settings: { familyEnabled: false, bookEnabled: false } })
  try {
    assert.equal((await w.get('/family')).status, 404)
    assert.equal((await w.post('/family/link', { mode: 'on' })).status, 404)
    assert.equal((await w.get('/book')).status, 404)
    assert.doesNotMatch(await (await w.get('')).text(), /\/family"|\/book"/)
    const about = await (await w.t.req('/about')).text()
    assert.doesNotMatch(about, /Family Circle|Book Studio/)
  } finally { await w.t.close() }
})

test('the book: printed with its QR codes, which open the voice until the links are renewed', async () => {
  const w = await world()
  try {
    await w.post('/book', { title: 'T', photos: '1', qr: '1', theme: 'sand', size: 'a5', layout: 'classic' })
    const html = await (await w.get('/book/print')).text()
    assert.match(html, /\/book-a5\.css/)
    assert.equal((await w.t.req('/book-a5.css')).status, 200)
    const token = w.signer.audio(w.memo, w.t.db.projectGet(w.id))
    assert.ok(html.includes(qrSvg(`http://127.0.0.1/a/${token}`, '')), 'the code in the book is the QR code of this address')
    const player = await w.g.get(`/a/${token}`)
    assert.equal(player.status, 200)
    assert.match(await player.text(), /data-play/)
    assert.equal(player.headers.get('x-robots-tag'), 'noindex')
    assert.equal((await w.g.get(`/a/${token}/${w.memo.id}`)).status, 302)
    assert.equal((await w.g.get(`/a/${token}/${w.photo.id}`)).status, 404, 'only its own voice')
    assert.equal((await w.g.get(`/a/${'x'.repeat(43)}`)).status, 404)
    await w.post('/book/qr-renew')
    assert.equal((await w.g.get(`/a/${token}`)).status, 200, 'nothing without the confirmation')
    await w.post('/book/qr-renew', { confirm: 'yes' })
    assert.equal((await w.g.get(`/a/${token}`)).status, 404)
  } finally { await w.t.close() }
})

test('the exports hold everything and no address, for the owner only', async () => {
  const w = await world()
  try {
    w.t.db.storyUpdate(w.story.id, { text_edited: 'Eravamo poveri, ma felici.', chapter: 'Infanzia', place: 'Torino' })
    const page = await (await w.get('/export')).text()
    assert.match(page, /voice-1\.m4a/)
    assert.match(page, /photo-1\.jpg/)
    const data = await (await w.get('/export.json')).json()
    assert.equal(data.format, 'heirloom-export')
    assert.equal(data.stories[0].original, 'Eravamo poveri ma felici.')
    assert.equal(data.stories[0].edited, 'Eravamo poveri, ma felici.')
    assert.equal(data.stories[0].files.length, 2)
    assert.doesNotMatch(JSON.stringify(data), /example\.test|olive/i)
    const md = await w.get('/export.md')
    assert.match(md.headers.get('content-type'), /markdown/)
    assert.match(await md.text(), /Eravamo poveri, ma felici\./)
    assert.equal((await w.get(`/media/${w.memo.id}`)).status, 302)
    const sam = await signIn(w.t, OTHER)
    for (const p of ['/export', '/export.json', '/book/print', `/media/${w.memo.id}`, '/family', '/preservation']) {
      assert.equal((await sam.get(`/app/p/${w.id}${p}`)).status, 404, p)
    }
    assert.equal((await w.g.get(`/app/p/${w.id}/export.json`)).status, 303, 'sign in first')
  } finally { await w.t.close() }
})

test('In Memoriam: nothing is sent again, the storyteller\'s links close, and everything is kept', async () => {
  const w = await world()
  try {
    await w.post('/family/link', { mode: 'on' })
    const family = /\/f\/[A-Za-z0-9_-]{43}/.exec(await (await w.get('/family')).text())[0]
    assert.equal((await w.get('/memoriam')).status, 200)
    await w.post('/memoriam')
    assert.equal(w.t.db.projectGet(w.id).status, 'active', 'nothing without the confirmation')
    assert.equal(flashOf(await w.post('/memoriam', { confirm: 'yes' })), 'memoriam')
    assert.equal(w.t.db.projectGet(w.id).status, 'preserved')
    assert.equal((await w.g.get(w.q)).status, 404)
    const sent = w.t.mailer.sent.length
    for (let i = 0; i < 4; i++) { w.t.advance(7 * DAY); await w.t.scheduler.run() }
    assert.equal(w.t.mailer.sent.length, sent)
    assert.equal((await w.g.get(family)).status, 200)
    const me = await signIn(w.t, PERSON)
    assert.match(await (await me.get(`/app/p/${w.id}/preservation`)).text(), /Kept in memoriam since/)
    assert.equal((await me.get(`/app/p/${w.id}/export.json`)).status, 200)
  } finally { await w.t.close() }
})

test('no storyteller page shows the family or the book', async () => {
  const w = await world()
  try {
    assert.doesNotMatch(await (await w.g.get(w.q)).text(), /Family Circle|Book Studio|\/f\/|memoriam/i)
  } finally { await w.t.close() }
})
