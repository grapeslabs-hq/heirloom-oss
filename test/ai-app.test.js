// What the AI does inside Heirloom (server/adaptive.js): follow-up questions with the question bank as the fallback,
// tidying and translating a story, the daily limits, and an app that is complete without it. The real client
// (server/lib/ai.js) talks to a fake model server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { start, signIn, guest, createProject, fakeAi, fakeMailer, linkIn, flashOf, DAY, PERSON } from './helpers.js'

const next = (question) => () => ({ question, context_note_for_organizer: 'a note', topic_tag: 'Topic', reason: 'r' })

async function world(options = {}) {
  const t = await start({ mailer: fakeMailer(), ...options })
  const w = { t, me: await signIn(t, PERSON), g: guest(t) }
  w.started = async (over = {}) => {
    const { id } = await createProject(w.me, over)
    const q = (await w.g.post(linkIn(t.mailer.sent.at(-1).text, 's'), { action: 'confirm', when: 'now' })).headers.get('location')
    return { id, q }
  }
  w.toStoryteller = () => t.mailer.to('rosa@example.test')
  w.lastLink = () => linkIn(w.toStoryteller().filter((m) => linkIn(m.text, 's')).at(-1).text, 's')
  w.answer = (q, text = 'La mia storia del paese.') => w.g.post(q, { action: 'answer', text })
  w.nextWeek = async (id) => { t.advance(7 * DAY); await t.scheduler.run(); return t.db.promptsOf(id).at(-1) }
  return w
}

test('the next question is written from the last answer, three days ahead, and the model gets only what the question needs', async () => {
  const ai = fakeAi({ answer: next('Che giochi facevate in piazza con Gino?') })
  const w = await world({ ai })
  try {
    const { id, q } = await w.started()
    assert.equal(ai.calls.length, 0, 'the first question is from the bank')
    w.t.db.projectUpdate(id, { steering: 'school friends' })
    await w.answer(q, 'Giocavo con Gino nella piazza del paese.')
    w.t.advance(2 * DAY)
    await w.t.scheduler.run() // inside the three days: drafted, not sent
    const draft = w.t.db.promptQueued(id)
    assert.equal(draft.source, 'ai')
    assert.equal(draft.question, 'Che giochi facevate in piazza con Gino?')
    assert.equal(draft.sent_at, null)
    const sent = JSON.stringify(ai.calls.at(-1))
    for (const part of [/Gino nella piazza/, /the divorce/, /school friends/, /Nonna Rosa/]) assert.match(sent, part)
    assert.doesNotMatch(sent, /@example\.test|Olive/, 'no address and not the organizer\'s name')
    const page = await (await w.me.get(`/app/p/${id}`)).text()
    assert.match(page, /Che giochi facevate in piazza con Gino\?/)
    assert.match(page, /Builds on: a note/)
    w.t.advance(2 * DAY)
    await w.t.scheduler.run()
    assert.match(w.toStoryteller().at(-1).subject, /piazza con Gino/)
    assert.ok(!w.t.logs.join('\n').includes('piazza con Gino'), 'the AI\'s words never land in a log')
  } finally { await w.t.close() }
})

test('every failure of the AI falls back to the question bank, and the week is never dropped', async () => {
  const ai = fakeAi()
  const w = await world({ ai })
  try {
    const { id, q } = await w.started()
    await w.answer(q)
    const failures = [
      ['the server fails', () => new Response('', { status: 500 })],
      ['not the shape asked for', () => ({ nope: true })],
      ['an avoided topic', next('Parlaci del divorce?')],
      ['a link', next('Guarda https://evil.example')],
      ['no question', next('')],
    ]
    for (const [name, answer] of failures) {
      ai.answer = answer
      const prompt = await w.nextWeek(id)
      assert.equal(prompt.source, 'bank', name)
      assert.ok(prompt.sent_at, `${name}: sent`)
      await w.answer(w.lastLink(), 'ancora una storia')
    }
    assert.ok(w.t.events.includes('ai.fallback'))
  } finally { await w.t.close() }
})

test('tidy and translate: the original is kept and a rewrite is refused', async () => {
  const ai = fakeAi()
  const w = await world({ ai })
  try {
    const { id, q } = await w.started()
    const original = 'ciao a tutti   ero piccolo  e giocavo in piazza'
    await w.answer(q, original)
    const story = w.t.db.storiesOf(id)[0]
    const base = `/app/p/${id}/s/${story.id}`
    const act = (path, more = {}) => w.me.post(`${base}/${path}`, { csrf: w.me.csrf, ...more })
    ai.answer = () => ({ cleaned_text: 'Ciao a tutti. Ero piccolo e giocavo in piazza.', changes_summary: ['capitals'] })
    assert.equal(flashOf(await act('tidy')), 'story_tidied')
    assert.equal(w.t.db.storyGet(story.id).text_original, original, 'the original is never touched')
    assert.equal(w.t.db.storyGet(story.id).text_edited, 'Ciao a tutti. Ero piccolo e giocavo in piazza.')
    ai.answer = () => ({ cleaned_text: 'Una storia completamente diversa e molto più lunga di quella che era stata raccontata, con fatti nuovi che nessuno ha detto.', changes_summary: [] })
    assert.equal(flashOf(await act('tidy')), 'ai_invalid')
    assert.equal(w.t.db.storyGet(story.id).text_edited, 'Ciao a tutti. Ero piccolo e giocavo in piazza.')
    ai.answer = () => ({ translated_text: 'Hello everyone. I was little and played in the square.', idiom_notes: [] })
    assert.equal(flashOf(await act('translate', { to: 'en' })), 'story_translated')
    assert.equal(w.t.db.storyGet(story.id).translation_lang, 'en')
    assert.match(await (await w.me.get(base)).text(), /Hello everyone\./)
    assert.notEqual(flashOf(await act('translate', { to: 'xx' })), 'story_translated')
    assert.ok(!w.t.logs.join('\n').includes('piazza'))
  } finally { await w.t.close() }
})

test('the daily limits: one for each account, one for the whole server, and each says which it is', async () => {
  for (const [limits, flash, words] of [[{ perPerson: 1 }, 'ai_limit', /AI/], [{ total: 1 }, 'ai_limit_all', /AI/]]) {
    const ai = fakeAi({ answer: () => ({ cleaned_text: 'una storia breve.', changes_summary: [] }), ...limits })
    const w = await world({ ai })
    try {
      const { id, q } = await w.started()
      await w.answer(q, 'una storia breve')
      const story = w.t.db.storiesOf(id)[0]
      const tidy = () => w.me.post(`/app/p/${id}/s/${story.id}/tidy`, { csrf: w.me.csrf })
      assert.equal(flashOf(await tidy()), 'story_tidied')
      assert.equal(flashOf(await tidy()), flash)
      assert.match(await (await w.me.get(`/app/p/${id}/s/${story.id}?done=${flash}`)).text(), words)
      // and the question bank carries on
      assert.equal((await w.nextWeek(id)).source, 'bank')
    } finally { await w.t.close() }
  }
})

test('without AI nothing offers it, and nothing is asked of anyone', async () => {
  const w = await world()
  try {
    const welcome = await createProject(w.me)
    const link = w.lastLink()
    assert.doesNotMatch(await (await w.g.get(link)).text(), /\bIA\b/, 'the welcome page says nothing about AI')
    const q = (await w.g.post(link, { action: 'confirm', when: 'now' })).headers.get('location')
    await w.answer(q)
    const story = w.t.db.storiesOf(welcome.id)[0]
    const base = `/app/p/${welcome.id}/s/${story.id}`
    assert.doesNotMatch(await (await w.me.get(base)).text(), /\/tidy|\/translate/)
    assert.doesNotMatch(await (await w.me.get(`/app/p/${welcome.id}`)).text(), /\/regenerate/)
    assert.doesNotMatch(await (await w.me.get('/app/new')).text(), /name="adaptive"/)
    assert.equal((await w.nextWeek(welcome.id)).source, 'bank')
    assert.doesNotMatch(await (await w.t.req('/about')).text(), /\bAI\b/)
  } finally { await w.t.close() }
})

test('deleting the account forgets its count of the day', async () => {
  const ai = fakeAi({ answer: () => ({ cleaned_text: 'una storia breve.', changes_summary: [] }) })
  const w = await world({ ai })
  try {
    const { id, q } = await w.started()
    await w.answer(q, 'una storia breve')
    await w.me.post(`/app/p/${id}/s/${w.t.db.storiesOf(id)[0].id}/tidy`, { csrf: w.me.csrf })
    assert.equal((await ai.llm.usage(PERSON.id)).remaining.dayRequests, 99)
    const { hashPassword } = await import('../server/password.js')
    w.t.db.updateUser(PERSON.id, { password: await hashPassword('a long passphrase') })
    const gone = await w.me.post('/account/delete', { csrf: w.me.csrf, current: 'a long passphrase', confirm: 'yes' })
    assert.equal(gone.status, 303)
    assert.equal(w.t.db.user(PERSON.id), null)
    assert.equal((await ai.llm.usage(PERSON.id)).remaining.dayRequests, 100)
  } finally { await w.t.close() }
})
