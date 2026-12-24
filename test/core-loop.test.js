// The core loop: creating a storyteller, the welcome handshake (double opt-in), the question and the answer, the stop link,
// the scheduler, the organizer's timeline and editing, deleting. Through the real request handler, an in-memory database,
// a clock the test moves and a mailer that records instead of sending.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { start, signIn, fakeMailer, guest, createProject, linkIn, projectForm, PERSON, OTHER, SAME_ORIGIN, DAY } from './helpers.js'
import { hashToken } from '../server/tokens.js'

const STORYTELLER = 'rosa@example.test'
const create = createProject

async function world(options = {}) {
  const mailer = fakeMailer()
  const t = await start({ mailer, ...options })
  const me = await signIn(t, PERSON)
  return { t, mailer, me, g: guest(t) }
}

test('a new project: the organizer fills the form, the storyteller gets one invitation with a private link and a stop link, nothing else', async () => {
  const { t, mailer, me } = await world()
  try {
    const { id, location } = await create(me)
    assert.match(location, /\?done=welcome_sent$/)
    const project = t.db.projectGet(id)
    assert.equal(project.status, 'awaiting')
    assert.equal(project.owner_id, PERSON.id)
    assert.equal(project.language, 'it')
    assert.deepEqual(JSON.parse(project.avoid_topics), ['the divorce'])
    assert.equal(mailer.sent.length, 1)
    const mail = mailer.sent[0]
    assert.equal(mail.to, STORYTELLER)
    assert.equal(mail.language, 'it', 'in the storyteller\'s language, not the organizer\'s')
    assert.match(mail.text, /^Ciao Nonna Rosa,/)
    assert.ok(linkIn(mail.text, 's') && linkIn(mail.text, 'stop'))
    assert.ok(mail.text.includes('I would love to save your stories for Maya.'))
    // the page lists it for its owner only
    const list = await (await me.get('/app')).text()
    assert.match(list, /Nonna Rosa/)
    assert.match(list, /Waiting for a yes/)
    assert.doesNotMatch(await (await (await signIn(t, OTHER)).get('/app')).text(), /Nonna Rosa/)
  } finally { await t.close() }
})

test('the form is checked: no name, a bad address or time zone, a link in the note, and too many projects are refused with the form kept', async () => {
  const { t, mailer, me } = await world({ settings: { maxProjects: 2 } })
  try {
    for (const bad of [{ name: '' }, { email: 'nope' }, { timezone: 'Mars/Base' }, { note: 'see https://evil.example' }, { note: 'log in at evil-example.com today' }, { note: 'evil.de/login' }, { language: 'xx' }, { cadence: 'daily' }, { theme: 'x' }]) {
      const r = await me.post('/app/projects', { csrf: me.csrf, ...projectForm(bad) })
      assert.equal(r.status, 400, JSON.stringify(bad))
      assert.match(await r.text(), /Please check the fields marked below\./)
    }
    assert.equal(mailer.sent.length, 0)
    await create(me)
    await create(me, { name: 'Nonno Gino', email: 'gino@example.test' })
    const third = await me.post('/app/projects', { csrf: me.csrf, ...projectForm({ email: 'x@example.test' }) })
    assert.equal(third.status, 409)
    assert.match(await third.text(), /reached the number of/)
    assert.equal(t.db.projectCountOf(PERSON.id), 2)
    // a form without the session's token is refused
    assert.equal((await me.post('/app/projects', { csrf: 'wrong', ...projectForm() })).status, 403)
  } finally { await t.close() }
})

test('a project is its owner\'s alone: another person gets a 404 for every page and change', async () => {
  const { t, me } = await world()
  try {
    const { id } = await create(me)
    const sam = await signIn(t, OTHER)
    for (const path of [`/app/p/${id}`, `/app/p/${id}/s/abcdefgh`]) assert.equal((await sam.get(path)).status, 404, path)
    for (const action of ['welcome', 'pause', 'resume', 'swap', 'settings', 'delete']) assert.equal((await sam.post(`/app/p/${id}/${action}`, { csrf: sam.csrf, confirm: 'yes' })).status, 404, action)
    assert.ok(t.db.projectGet(id))
    // signed out: the sign-in; a change without a session is refused
    assert.equal((await t.req(`/app/p/${id}`)).status, 303)
    assert.equal((await t.req(`/app/p/${id}/pause`, { method: 'POST', headers: SAME_ORIGIN })).status, 401)
  } finally { await t.close() }
})

test('links are random, stored only as a SHA-256, and a copy of the database opens nothing', async () => {
  const { t, mailer, me } = await world()
  try {
    const { id } = await create(me)
    const path = linkIn(mailer.sent[0].text, 's')
    const raw = path.split('/')[2]
    assert.equal(raw.length, 43)
    assert.ok(t.db.tokenFind(hashToken(raw)), 'its hash is known')
    assert.equal(t.db.tokenFind(raw), null, 'the link itself is not stored')
    assert.equal(hashToken(raw).length, 64)
    assert.equal(t.db.tokenFind(hashToken(raw)).project_id, id)
    // a wrong or malformed link looks like any closed link
    assert.equal((await t.req('/s/short')).status, 404)
    for (const bad of [`/s/${'a'.repeat(43)}`, `/stop/${'b'.repeat(43)}`]) {
      const r = await t.req(bad)
      assert.equal(r.status, 404)
      assert.match(await r.text(), /This link does not work any more/)
    }
  } finally { await t.close() }
})

test('the welcome page: the organizer\'s note, a clear yes or not now, no account, never cached or sent on', async () => {
  const { t, mailer, me, g } = await world()
  try {
    await create(me)
    const path = linkIn(mailer.sent[0].text, 's')
    const r = await g.get(path)
    assert.equal(r.status, 200)
    const html = await r.text()
    assert.match(html, /<html lang="it"/)
    assert.match(html, /I would love to save your stories for Maya\./)
    assert.match(html, /name="action" value="confirm"/)
    assert.match(html, /name="action" value="decline"/)
    assert.doesNotMatch(html, /account-menu|sign-in|Sign in/i)
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/)
    assert.equal(r.headers.get('cache-control'), 'no-store')
    assert.equal(r.headers.get('referrer-policy'), 'same-origin')
    assert.match(r.headers.get('x-robots-tag'), /noindex/)
    // opening it changes nothing
    assert.equal(t.db.projectGet(t.db.projectsOf(PERSON.id)[0].id).status, 'awaiting')
  } finally { await t.close() }
})

test('double opt-in: no question is ever sent before the storyteller confirms; "not right now" ends it', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    t.advance(20 * DAY)
    await t.scheduler.run()
    assert.equal(mailer.sent.length, 1, 'only the invitation')
    const path = linkIn(mailer.sent[0].text, 's')
    const r = await g.post(path, { action: 'decline' })
    assert.equal(r.status, 200)
    assert.match(await r.text(), /<h1>/)
    assert.equal(t.db.projectGet(id).status, 'stopped')
    assert.equal(t.db.projectGet(id).paused_by, 'declined')
    t.advance(30 * DAY)
    await t.scheduler.run()
    assert.equal(mailer.sent.length, 1, 'nothing more, ever')
    assert.equal((await g.get(path)).status, 404, 'the link is spent')
    assert.match(await (await (await signIn(t, PERSON)).get(`/app/p/${id}`)).text(), /Not right now/)
  } finally { await t.close() }
})

test('confirming starts the schedule on the storyteller\'s day and hour in their time zone; the link works once', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    const path = linkIn(mailer.sent[0].text, 's')
    const r = await g.post(path, { action: 'confirm', when: 'later', day: '3', large: '1', nudge: '1' })
    assert.equal(r.status, 200)
    const p = t.db.projectGet(id)
    assert.equal(p.status, 'active')
    assert.equal(p.large_text, 1)
    assert.equal(p.nudge, 1)
    assert.equal(p.cadence_day, 3, 'their own day')
    // 2026-01-01 is a Thursday; the next Wednesday is the 7th, 10:00 in Rome (UTC+1): 09:00 UTC
    assert.equal(p.next_prompt_at, Date.UTC(2026, 0, 7, 9, 0))
    assert.equal(t.db.promptsOf(id).length, 0, 'no question yet')
    assert.equal((await g.get(path)).status, 404, 'the invitation link is spent')
    assert.equal((await g.post(path, { action: 'confirm' })).status, 404)
  } finally { await t.close() }
})

test('answering at once: the first question appears, the answer is saved with its words untouched, the organizer is told, the thank-you can be edited for 48 hours', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    const r = await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'now', day: '0' })
    assert.equal(r.status, 303)
    const questionPath = r.headers.get('location')
    assert.match(questionPath, /^\/s\/[A-Za-z0-9_-]{43}$/)
    const page = await (await g.get(questionPath)).text()
    assert.match(page, /<h1 class="question">/)
    assert.match(page, /Qual è il tuo primo ricordo\?/, 'the first question of the open mix, in Italian')
    const words = 'Il mio primo ricordo e la cucina di mia madre,  con le  mani nella farina.\n\nSecondo paragrafo!'
    const done = await g.post(questionPath, { action: 'answer', text: words })
    assert.equal(done.status, 200)
    assert.match(await done.text(), /<h1>/)
    const stories = t.db.storiesOf(id)
    assert.equal(stories.length, 1)
    assert.equal(stories[0].text_original, words, 'exactly what they wrote')
    assert.equal(stories[0].text_edited, null)
    assert.ok(t.db.promptsOf(id)[0].answered_at)
    // the organizer's email, in their language, with a link to the story and a stop link; no story text
    const note = mailer.to(PERSON.email)
    assert.equal(note.length, 1)
    assert.ok(note[0].text.includes(`/app/p/${id}/s/${stories[0].id}`))
    assert.ok(linkIn(note[0].text, 'stop'))
    assert.ok(!note[0].text.includes('farina') && !note[0].html.includes('farina'))
    // reopened within two days: the answer can be changed
    t.advance(DAY)
    assert.match(await (await g.get(questionPath)).text(), /farina/)
    await g.post(questionPath, { action: 'answer', text: 'Corretto.' })
    assert.equal(t.db.storiesOf(id)[0].text_original, 'Corretto.')
    // after 48 hours it is closed for changes
    t.advance(3 * DAY)
    await g.post(questionPath, { action: 'answer', text: 'Troppo tardi.' })
    assert.equal(t.db.storiesOf(id)[0].text_original, 'Corretto.')
    assert.doesNotMatch(await (await g.get(questionPath)).text(), /<textarea/)
  } finally { await t.close() }
})

test('the draft is saved as they type, comes back when they return, and is gone once they answer', async () => {
  const { t, mailer, me, g } = await world()
  try {
    await create(me)
    const q = (await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'now' })).headers.get('location')
    assert.equal((await g.post(`${q}/draft`, { text: 'Era una mattina di' })).status, 204)
    assert.match(await (await g.get(q)).text(), /Era una mattina di/)
    assert.equal((await t.req(`${q}/draft`, { method: 'POST', body: 'text=x', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status, 403, 'from this origin only')
    await g.post(q, { action: 'answer', text: 'Era una mattina di sole.' })
    const prompt = t.db.promptsOf(t.db.projectsOf(PERSON.id)[0].id)[0]
    assert.equal(t.db.draftGet(prompt.id), null)
  } finally { await t.close() }
})

test('swap, remind me, skip and larger text on the question page', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    const q = (await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'now' })).headers.get('location')
    const first = t.db.promptsOf(id)[0]
    assert.equal((await g.post(q, { action: 'swap' })).status, 303)
    const swapped = t.db.promptGet(first.id)
    assert.notEqual(swapped.question_id, first.question_id)
    assert.equal(swapped.source, 'bank')
    await g.post(q, { action: 'remind' })
    assert.equal(t.db.promptGet(first.id).remind_at, t.clock.now + 3 * DAY)
    await g.post(q, { action: 'large' })
    assert.equal(t.db.projectGet(id).large_text, 1)
    assert.match(await (await g.get(q)).text(), /class="guest big"/)
    const r = await g.post(q, { action: 'skip' })
    assert.equal(r.status, 200)
    assert.ok(t.db.promptGet(first.id).skipped_at)
    assert.equal(t.db.storyCount(id), 0, 'a skipped question makes no story')
  } finally { await t.close() }
})

test('the scheduler: a question goes out on the day, once however many times it runs, and the next date moves on', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'later', day: '0' })
    const due = t.db.projectGet(id).next_prompt_at
    assert.equal(due, Date.UTC(2026, 0, 4, 9, 0))
    t.advance(due - t.clock.now - 60e3)
    assert.equal((await t.scheduler.run()).sent, 0, 'not yet')
    t.advance(120e3)
    const [a, b] = await Promise.all([t.scheduler.run(), t.scheduler.run()])
    assert.equal(a.sent + (a === b ? 0 : b.sent), 1)
    await t.scheduler.run()
    const mails = mailer.to(STORYTELLER).filter((m) => m.idempotencyKey?.startsWith('heirloom-prompt-'))
    assert.equal(mails.length, 1, 'one email')
    assert.equal(mails[0].subject, t.db.promptsOf(id)[0].question, 'the question is the subject')
    assert.ok(mails[0].text.includes(t.db.promptsOf(id)[0].question))
    assert.ok(linkIn(mails[0].text, 's') && linkIn(mails[0].text, 'stop'))
    assert.equal(t.db.projectGet(id).next_prompt_at, Date.UTC(2026, 0, 11, 9, 0), 'a week on, same hour')
    assert.equal(t.db.promptsOf(id).length, 1)
    assert.ok(t.events.includes('scheduler.run'))
    assert.ok(t.events.includes('mail.sent'))
  } finally { await t.close() }
})

test('the scheduler: the same period never makes two questions, and a late run sends one and moves on, not a backlog', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'later', day: '0' })
    t.advance(40 * DAY) // Heirloom was down for weeks
    await t.scheduler.run()
    await t.scheduler.run()
    assert.equal(mailer.to(STORYTELLER).filter((m) => m.idempotencyKey?.startsWith('heirloom-prompt-')).length, 1)
    assert.ok(t.db.projectGet(id).next_prompt_at > t.clock.now, 'the next date is in the future')
    // the database refuses a second question for the same period
    const p = t.db.promptsOf(id)[0]
    assert.equal(t.db.promptCreate({ id: 'dup', project_id: id, source: 'bank', question: 'again', period_key: p.period_key }), false)
  } finally { await t.close() }
})

test('the scheduler: a mail server failing keeps the question for the next run (and gives it up after six tries); email off sends nothing and loses nothing', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'later', day: '0' })
    t.advance(7 * DAY)
    mailer.status = 'skipped'
    assert.equal((await t.scheduler.run()).skipped, 1)
    mailer.status = 'failed'
    const r = await t.scheduler.run()
    assert.equal(r.failed, 1)
    assert.equal(t.db.promptsOf(id)[0].sent_at, null, 'not marked sent')
    assert.ok(t.events.includes('mail.failed'))
    mailer.status = 'sent'
    assert.equal((await t.scheduler.run()).sent, 1)
    assert.ok(t.db.promptsOf(id)[0].sent_at)
    // six failures: this period is given up, the storyteller is never mailed twice for it
    t.advance(7 * DAY)
    mailer.status = 'failed'
    for (let i = 0; i < 6; i++) await t.scheduler.run()
    assert.ok(t.events.includes('scheduler.gave_up'))
    assert.ok(t.db.projectGet(id).next_prompt_at > t.clock.now)
  } finally { await t.close() }
})

test('the stop link: opening it changes nothing, one button pauses or stops; a paused storyteller can start again, the organizer cannot do it for them', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    const stop = linkIn(mailer.sent[0].text, 'stop')
    await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'later', day: '0' })
    const open = await g.get(stop)
    assert.equal(open.status, 200)
    assert.equal(t.db.projectGet(id).status, 'active', 'a GET changes nothing (mail scanners open links)')
    assert.match(await open.text(), /name="action" value="pause"/)
    const paused = await (await g.post(stop, { action: 'pause' })).text()
    assert.equal(t.db.projectGet(id).status, 'paused')
    assert.equal(t.db.projectGet(id).paused_by, 'storyteller')
    const again = /\/stop\/[A-Za-z0-9_-]{43}/.exec(paused)[0]
    t.advance(30 * DAY)
    await t.scheduler.run()
    assert.equal(mailer.to(STORYTELLER).length, 1, 'paused: nothing is sent')
    // the organizer sees it, and cannot resume it
    const me2 = await signIn(t, PERSON)
    assert.match(await (await me2.get(`/app/p/${id}`)).text(), /paused the questions/)
    me.cookie = me2.cookie; me.csrf = me2.csrf; me.get = me2.get; me.post = me2.post
    await me.post(`/app/p/${id}/resume`, { csrf: me.csrf })
    assert.equal(t.db.projectGet(id).status, 'paused')
    // the storyteller resumes; the old stop links are replaced
    assert.equal((await g.post(again, { action: 'resume' })).status, 200)
    assert.equal(t.db.projectGet(id).status, 'active')
    assert.equal((await g.get(again)).status, 404, 'rotated on resume')
    assert.ok(t.db.projectGet(id).next_prompt_at > t.clock.now)
    // stopping is for good, and nothing more is ever sent
    const next = linkIn((await (async () => { t.advance(10 * DAY); await t.scheduler.run(); return mailer.sent.at(-1) })()).text, 'stop')
    await g.post(next, { action: 'stop' })
    assert.equal(t.db.projectGet(id).status, 'stopped')
    const sent = mailer.sent.length
    t.advance(60 * DAY)
    await t.scheduler.run()
    assert.equal(mailer.sent.length, sent)
    const me3 = await signIn(t, PERSON)
    assert.match(await (await me3.get(`/app/p/${id}`)).text(), /asked to stop the emails/)
  } finally { await t.close() }
})

test('the organizer\'s one-click stop of notifications, and the weekly summary', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    const q = (await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'now' })).headers.get('location')
    // weekly summary: no email per story, one a week
    await me.post(`/app/p/${id}/settings`, { csrf: me.csrf, language: 'it', timezone: 'Europe/Rome', cadence: 'weekly', day: '0', hour: '10', theme: 'open', avoid: '', notify: 'weekly' })
    assert.equal(t.db.projectGet(id).notify, 'weekly')
    t.advance(3600e3)
    await g.post(q, { action: 'answer', text: 'Una storia.' })
    assert.equal(mailer.to(PERSON.email).length, 0, 'not at once')
    t.advance(8 * DAY)
    assert.equal((await t.scheduler.run()).digests, 1)
    assert.equal((await t.scheduler.run()).digests, 0, 'once')
    const digest = mailer.to(PERSON.email)
    assert.equal(digest.length, 1)
    const asked = t.db.promptsOf(id).find((p) => p.answered_at).question
    assert.ok(digest[0].text.includes(`${asked}\nWritten\n`), 'the question and what the answer is')
    assert.ok(!digest[0].text.includes('Una storia.') && !digest[0].html.includes('Una storia.'), 'never the answer')
    const stop = linkIn(digest[0].text, 'stop')
    assert.equal((await g.get(stop)).status, 200)
    assert.equal(t.db.projectGet(id).notify, 'weekly', 'opening it changes nothing')
    await g.post(stop, { action: 'digest_off' })
    assert.equal(t.db.projectGet(id).notify, 'off')
    t.advance(30 * DAY)
    await t.scheduler.run()
    assert.equal(mailer.to(PERSON.email).length, 1)
    // the next summary holds only what came after the last one
    t.db.projectUpdate(id, { notify: 'weekly' })
    const [again] = t.db.promptsOf(id).filter((p) => !p.answered_at && p.sent_at)
    t.db.storyCreate({ id: 'later', prompt_id: again.id, project_id: id, text_original: 'Un\'altra storia.' })
    await t.scheduler.run()
    const next = mailer.to(PERSON.email).at(-1)
    assert.equal(mailer.to(PERSON.email).length, 2)
    assert.ok(next.text.includes(again.question) && !next.text.includes(asked), 'not the story of the summary before')
  } finally { await t.close() }
})

test('a reminder the storyteller asked for, and the one gentle nudge for those who opted in (never twice)', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'later', day: '0', nudge: '1' })
    t.advance(7 * DAY)
    await t.scheduler.run()
    const asked = () => mailer.to(STORYTELLER).filter((m) => m.idempotencyKey?.startsWith('heirloom-prompt-'))
    assert.equal(asked().length, 1)
    t.advance(2 * DAY)
    assert.equal((await t.scheduler.run()).nudges, 0)
    t.advance(3 * DAY)
    assert.equal((await t.scheduler.run()).nudges, 1, 'four days of silence: one nudge')
    t.advance(2 * DAY)
    assert.equal((await t.scheduler.run()).nudges, 0, 'never a second for the same question')
    assert.equal(mailer.to(STORYTELLER).filter((m) => m.idempotencyKey?.startsWith('heirloom-nudge-')).length, 1)
    // not opted in: no nudge, but "remind me" is honoured
    const second = await create(me, { name: 'Gino', email: 'gino@example.test' })
    await g.post(linkIn(mailer.to('gino@example.test')[0].text, 's'), { action: 'confirm', when: 'now' })
    const prompt = t.db.promptsOf(second.id)[0]
    t.advance(10 * DAY)
    await t.scheduler.run()
    assert.equal(mailer.to('gino@example.test').filter((m) => m.idempotencyKey?.startsWith('heirloom-nudge-')).length, 0)
    t.db.promptUpdate(prompt.id, { remind_at: t.clock.now + DAY })
    t.advance(2 * DAY)
    await t.scheduler.run()
    assert.equal(mailer.to('gino@example.test').filter((m) => m.idempotencyKey?.startsWith('heirloom-nudge-')).length, 1)
  } finally { await t.close() }
})

test('the organizer: next question preview, a question of their own, another from the bank, pause and resume', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    assert.match(await (await me.get(`/app/p/${id}`)).text(), /Waiting for Nonna Rosa to say yes/)
    await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'later', day: '0' })
    const page = await (await me.get(`/app/p/${id}`)).text()
    assert.match(page, /class="next-question"/)
    assert.match(page, /From the question bank/)
    const first = t.db.promptQueued(id)
    await me.post(`/app/p/${id}/swap`, { csrf: me.csrf })
    assert.notEqual(t.db.promptQueued(id).question_id, first.question_id)
    const mine = 'Cosa facevi nella bottega di tuo padre?'
    await me.post(`/app/p/${id}/question`, { csrf: me.csrf, question: mine })
    assert.equal(t.db.promptQueued(id).question, mine)
    assert.equal(t.db.promptQueued(id).source, 'custom')
    assert.match(await (await me.get(`/app/p/${id}`)).text(), /Your own question/)
    assert.equal((await me.post(`/app/p/${id}/question`, { csrf: me.csrf, question: 'x'.repeat(401) })).headers.get('location'), `/app/p/${id}?done=question_bad`)
    t.advance(7 * DAY)
    await t.scheduler.run()
    assert.equal(mailer.to(STORYTELLER).at(-1).subject, mine, 'the email carries the organizer\'s question')
    // pause and resume
    await me.post(`/app/p/${id}/pause`, { csrf: me.csrf })
    assert.equal(t.db.projectGet(id).status, 'paused')
    t.advance(30 * DAY)
    const sent = mailer.sent.length
    await t.scheduler.run()
    assert.equal(mailer.sent.length, sent)
    const again = await signIn(t, PERSON)
    await again.post(`/app/p/${id}/resume`, { csrf: again.csrf })
    assert.equal(t.db.projectGet(id).status, 'active')
  } finally { await t.close() }
})

test('the invitation can be sent again once a day, three times at most; a failure is shown and not counted', async () => {
  const { t, mailer, me } = await world()
  try {
    mailer.status = 'failed'
    const { id, location } = await create(me)
    assert.match(location, /welcome_failed/)
    assert.equal(t.db.projectGet(id).welcome_count, 0)
    mailer.status = 'sent'
    const again = (path = 'welcome') => me.post(`/app/p/${id}/${path}`, { csrf: me.csrf })
    assert.match((await again()).headers.get('location'), /welcome_sent/)
    assert.match((await again()).headers.get('location'), /welcome_wait/, 'not twice in a day')
    t.advance(DAY + 1)
    assert.match((await again()).headers.get('location'), /welcome_sent/)
    t.advance(DAY + 1)
    assert.match((await again()).headers.get('location'), /welcome_sent/)
    t.advance(DAY + 1)
    assert.match((await again()).headers.get('location'), /welcome_wait/, 'three in all')
    // each new invitation replaces the link before it
    const links = mailer.sent.filter((m) => m.idempotencyKey?.startsWith('heirloom-welcome-')).map((m) => linkIn(m.text, 's'))
    assert.equal(new Set(links).size, links.length)
    assert.equal((await t.req(links[1])).status, 404)
    assert.equal((await t.req(links.at(-1))).status, 200)
  } finally { await t.close() }
})

test('a story: light editing keeps the original beside the edit, shows what changed, can be restored; tags; deleting', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    const q = (await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'now' })).headers.get('location')
    await g.post(q, { action: 'answer', text: 'mia nonna faceva il pane   ogni sabato' })
    const story = t.db.storiesOf(id)[0]
    const url = `/app/p/${id}/s/${story.id}`
    assert.match(await (await me.get(`/app/p/${id}`)).text(), /mia nonna faceva il pane/)
    const edit = await me.post(url, { csrf: me.csrf, text: 'Mia nonna faceva il pane ogni sabato.', chapter: 'Famiglia', decade: '1960s', place: 'Roma' })
    assert.equal(edit.status, 303)
    const saved = t.db.storyGet(story.id)
    assert.equal(saved.text_original, 'mia nonna faceva il pane   ogni sabato', 'the storyteller\'s words are kept')
    assert.equal(saved.text_edited, 'Mia nonna faceva il pane ogni sabato.')
    assert.deepEqual([saved.chapter, saved.decade, saved.place], ['Famiglia', '1960s', 'Roma'])
    const page = await (await me.get(url)).text()
    assert.match(page, /Original and edit side by side/)
    assert.match(page, /<mark class="removed">/)
    assert.match(page, /<mark class="added">/)
    await me.post(`${url}/restore`, { csrf: me.csrf })
    assert.equal(t.db.storyGet(story.id).text_edited, null)
    assert.equal(t.db.storyGet(story.id).text_original, 'mia nonna faceva il pane   ogni sabato')
    // delete needs the box ticked
    await me.post(`${url}/delete`, { csrf: me.csrf })
    assert.ok(t.db.storyGet(story.id))
    await me.post(`${url}/delete`, { csrf: me.csrf, confirm: 'yes' })
    assert.equal(t.db.storyGet(story.id), null)
  } finally { await t.close() }
})

test('Settings: a new day moves the next question and asks again for the new date; topics to skip and notifications are saved; delete needs a tick', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'later', day: '0' })
    const queued = (await me.get(`/app/p/${id}`), t.db.promptQueued(id))
    const r = await me.post(`/app/p/${id}/settings`, { csrf: me.csrf, language: 'it', timezone: 'Europe/Rome', cadence: 'monthly', day: '0', monthday: '15', hour: '9', theme: 'family', avoid: 'the war\nmoney', notify: 'off' })
    assert.match(r.headers.get('location'), /saved/)
    const p = t.db.projectGet(id)
    assert.deepEqual([p.cadence, p.cadence_day, p.cadence_hour, p.theme_pack, p.notify], ['monthly', 15, 9, 'family', 'off'])
    assert.deepEqual(JSON.parse(p.avoid_topics), ['the war', 'money'])
    assert.equal(p.next_prompt_at, Date.UTC(2026, 0, 15, 8, 0))
    assert.equal(t.db.promptGet(queued.id), null, 'the old queued question is dropped and chosen again for the new date')
    assert.match(await (await me.get(`/app/p/${id}`)).text(), /<ui-dialog id="settings"/)
    // an invalid change is refused and nothing changes
    await me.post(`/app/p/${id}/settings`, { csrf: me.csrf, language: 'xx', timezone: 'Nowhere/Land', cadence: 'weekly', day: '0', hour: '9', theme: 'family' })
    assert.equal(t.db.projectGet(id).timezone, 'Europe/Rome')
    // deleting
    await me.post(`/app/p/${id}/delete`, { csrf: me.csrf })
    assert.ok(t.db.projectGet(id))
    const gone = await me.post(`/app/p/${id}/delete`, { csrf: me.csrf, confirm: 'yes' })
    assert.equal(gone.headers.get('location'), '/app')
    assert.equal(t.db.projectGet(id), null)
    assert.equal((await g.get(linkIn(mailer.sent[0].text, 'stop'))).status, 404, 'its links die with it')
  } finally { await t.close() }
})


test('deleting the account removes its storytellers, stories, links and drafts; nobody else loses anything', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const sam = await signIn(t, OTHER)
    const mine = await create(me)
    const theirs = await create(sam, { name: 'Gino', email: 'gino@example.test' })
    const q = (await g.post(linkIn(mailer.sent[0].text, 's'), { action: 'confirm', when: 'now' })).headers.get('location')
    await g.post(q, { action: 'answer', text: 'Una storia.' })
    t.db.deletePerson(PERSON.id)
    assert.equal(t.db.projectGet(mine.id), null)
    assert.equal(t.db.storiesOf(mine.id).length, 0)
    assert.equal(t.db.promptsOf(mine.id).length, 0)
    assert.equal(t.db.tokenFind(hashToken(q.split('/')[2])), null)
    assert.equal(t.db.user(PERSON.id), null)
    assert.ok(t.db.projectGet(theirs.id), 'someone else\'s storyteller is untouched')
    assert.equal((await g.get(q)).status, 404)
    assert.equal((await me.get('/app')).status, 303, 'signed out at once')
  } finally { await t.close() }
})

test('without a mail server the app says so, and nothing is marked as sent', async () => {
  const mailer = fakeMailer({ enabled: false })
  const t = await start({ mailer })
  try {
    const me = await signIn(t, PERSON)
    assert.match(await (await me.get('/app/new')).text(), /SMTP|email/i)
    const { id } = await create(me)
    assert.equal(t.db.projectGet(id).welcome_count, 0)
    assert.match(await (await me.get(`/app/p/${id}`)).text(), /This server sends no email yet/)
  } finally { await t.close() }
})

test('two answers that arrive together make one story', async () => {
  const { t, mailer, me, g } = await world()
  try {
    const { id } = await create(me)
    const q = (await g.post(linkIn(mailer.sent.at(-1).text, 's'), { action: 'confirm', when: 'now' })).headers.get('location')
    const held = []
    const send = () => t.req(q, {
      method: 'POST', duplex: 'half', headers: { ...SAME_ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
      body: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('action=answer&text=Once')); held.push(c) } }),
    })
    const both = [send(), send()]
    await new Promise((r) => setTimeout(r, 50)) // both requests are now waiting for the rest of their form
    for (const c of held) c.close()
    for (const r of await Promise.all(both)) assert.equal(r.status, 200)
    assert.equal(t.db.storyCount(id), 1)
  } finally { await t.close() }
})
