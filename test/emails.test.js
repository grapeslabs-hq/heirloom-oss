// The emails (server/emails.js composes them, server/mail-html.js gives them their look): every kind in every language, the
// text part next to the HTML, other people's words, and what an answer holds without a word of it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { escapeHtml } from '../server/mail-frame.js'
import { DIGEST_MAX, composeEmail, createEmails, durationText } from '../server/emails.js'
import { mailImages } from '../server/mail-html.js'
import { CODES, translatorFor } from '../server/i18n.js'
import { greeting } from '../server/mail.js'
import { openDb } from '../server/db.js'
import { fakeMailer, linkIn } from './helpers.js'

const DAY = 86400e3
const LINK = `https://heirloom.example/s/${'a'.repeat(43)}`
const STOP = `https://heirloom.example/stop/${'b'.repeat(43)}`
const QUESTION = 'What was Sunday like in your house?'
const answer = (over = {}) => ({ text: true, voices: 0, seconds: 0, photos: 0, ...over })
const FULL = answer({ voices: 1, seconds: 160, photos: 2 })
const stories = (n, of = answer()) => Array.from({ length: n }, (_, i) => ({ question: `Question ${i}?`, answer: of, link: `https://heirloom.example/app/p/p1/s/s${i}` }))

/** One of each kind, and of each variant with words of its own. */
const SAMPLES = {
  welcome: ['welcome', { organizer: 'Marta', note: 'You tell the best stories.\nAlways.' }],
  'welcome without a note': ['welcome', { organizer: 'Marta', note: '' }],
  prompt: ['prompt', { question: QUESTION, voice: true }],
  'prompt without recording': ['prompt', { question: QUESTION, voice: false }],
  nudge: ['nudge', { question: QUESTION, voice: true }],
  story: ['story', { storyteller: 'Agnes', question: QUESTION, answer: FULL }],
  digest: ['digest', { storyteller: 'Agnes', count: 3, week: true, stories: stories(3, FULL) }],
  'digest of one story': ['digest', { storyteller: 'Agnes', count: 1, week: true, stories: stories(1) }],
  'digest of a long time': ['digest', { storyteller: 'Agnes', count: 40, week: false, stories: stories(DIGEST_MAX, answer({ text: false, photos: 1 })) }],
  invite: ['invite', { organizer: 'Marta', storyteller: 'Agnes' }],
  'invite to a finished book': ['invite', { organizer: 'Marta', storyteller: 'Agnes', stage: 'told' }],
  'invite before the first story': ['invite', { organizer: 'Marta', storyteller: 'Agnes', stage: 'new' }],
}
const compose = (sample, language = 'en', over = {}) => composeEmail(SAMPLES[sample][0], language, { name: 'Rosa', link: LINK, stop: STOP, ...SAMPLES[sample][1], ...over })

const plain = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;|\u00a0/g, ' ').replace(/&amp;/g, '&')
/** The words of the HTML as they are read, one entry for each piece between two tags. */
const wordsOf = (html) => {
  const body = html.slice(html.indexOf('<body')).replace(/<div style="display:none.*?<\/div>/s, '').replace(/<!--.*?-->/gs, '')
  return body.split(/<[^>]+>/).map((s) => plain(s).trim()).filter(Boolean)
}
const preheaderOf = (html) => plain(/<div style="display:none[^>]*>(.*?)&#847;/s.exec(html)[1])

test('every kind in every language: whole sentences, the links in both parts, and only its own pictures', () => {
  for (const language of CODES) {
    for (const sample of Object.keys(SAMPLES)) {
      const where = `${sample}, ${language}`
      const { subject, text, html, language: said } = compose(sample, language)
      assert.equal(said, language)
      assert.ok(subject && !/[\n{}*]/.test(subject), `${where}: ${subject}`)
      assert.doesNotMatch(text, /[{}*]|undefined|null/, where)
      const words = wordsOf(html)
      assert.doesNotMatch(words.join('\n'), /[{}*]|undefined|null|mail\./, where)
      assert.ok(text.startsWith(greeting(language, 'Rosa')), `${where}: the greeting first`)
      assert.ok(html.startsWith('<!doctype html>') && html.includes(`<html lang="${language}">`), where)
      const preheader = preheaderOf(html)
      assert.ok(preheader && !preheader.includes('{') && preheader !== subject, `${where}: ${preheader}`)
      for (const href of [LINK, ...(sample.startsWith('invite') ? [] : [STOP])]) {
        assert.ok(text.includes(`\n${href}`), `${where}: ${href} in the text`)
        assert.ok(html.includes(`href="${href}"`), `${where}: ${href} in the HTML`)
      }
      // pictures travel inside the message: exactly those it shows, never one from a server; and nothing email clients drop
      const shown = [...html.matchAll(/src="([^"]*)"/g)].map((m) => m[1])
      assert.ok(shown.length > 0 && shown.every((s) => s.startsWith('cid:')), where)
      assert.deepEqual(mailImages.attachments(html).map((a) => `cid:${a.cid}`).sort(), [...new Set(shown)].sort(), where)
      assert.doesNotMatch(html, /<script|<svg|display:\s*(flex|grid)|position:|margin:[^;"]*-\d/, where)
      assert.ok(Buffer.byteLength(html) < 60_000, `${where}: Gmail cuts a message at 102 KB`)
    }
  }
})

test('the text part says everything the HTML says, in the same order, with every link written out', () => {
  for (const language of CODES) {
    for (const sample of Object.keys(SAMPLES)) {
      const { subject, text, html } = compose(sample, language)
      const body = text.replaceAll('\u00a0', ' ')
      const title = wordsOf(/<h1.*?<\/h1>/s.exec(html)[0].replace('<h1', '<body><h1'))[0]
      let at = 0
      for (const words of wordsOf(html)) {
        assert.ok(body.includes(words), `${sample}, ${language}: "${words}" is not in the text`)
        if (words === title || words === greeting(language, 'Rosa')) continue // the text starts with the greeting
        const next = body.indexOf(words, at)
        assert.ok(next >= at, `${sample}, ${language}: "${words}" comes in another order`)
        at = next
      }
      for (const [, href] of html.matchAll(/href="([^"]+)"/g)) assert.ok(text.includes(href), `${sample}, ${language}: ${href}`)
      assert.ok(subject.length > 0)
    }
  }
})

test('every word of the emails is used', () => {
  const code = ['emails.js', 'views-app.js', 'routes-guest.js'].map((f) => readFileSync(new URL(`../server/${f}`, import.meta.url), 'utf8')).join('\n')
  const keys = Object.keys(JSON.parse(readFileSync(new URL('../locales/en.json', import.meta.url), 'utf8'))).filter((k) => k.startsWith('mail.'))
  for (const key of new Set(keys.map((k) => k.replace(/\.(one|few|many|other)$/, '')))) {
    assert.ok(code.includes(`'${key}'`) || key.startsWith('mail.organizer.story.holds.') || /^mail\.(verify|reset|exists)\./.test(key), `${key} is not used`)
  }
})

test('the question is the subject and the headline; a promise to keep the voice only while it can be recorded', () => {
  const asked = compose('prompt')
  assert.equal(asked.subject, QUESTION)
  assert.match(asked.html, /<h1[^>]*>What was Sunday like in your house\?<\/h1>/)
  assert.equal(preheaderOf(asked.html), 'Hello Rosa, here is your next question.')
  assert.match(asked.text, /your voice is saved too/)
  assert.doesNotMatch(compose('prompt without recording').text, /voice/)
  const again = compose('nudge')
  assert.equal(again.subject, QUESTION)
  assert.match(again.text, /^Hello Rosa,\n\nNo hurry at all\. Your question is still waiting for you\./)
  assert.equal(again.text.match(/No hurry/g).length, 1, 'said once')
  // the longest question an organizer can write: whole in the email, shortened in the subject, set smaller
  const long = compose('prompt', 'en', { question: `${'Tell me about the lake. '.repeat(16)}\nAnd the boat?` })
  assert.ok(long.subject.length <= 110 && long.subject.endsWith('…') && !long.subject.includes('\n'))
  assert.match(long.html, /<h1 class="long"[^>]*font-size:30px.*<br>And the boat\?<\/h1>/s)
  assert.ok(long.text.includes('And the boat?'))
})

test('names, notes and questions are other people\'s words: never markup, never a link of theirs', () => {
  const evil = '<b>"x"&</b><img src=x onerror=alert(1)>'
  for (const [sample, over] of [['welcome', { note: evil, organizer: evil, name: evil }], ['prompt', { question: evil, name: evil }], ['story', { question: evil, storyteller: evil, name: evil }], ['digest', { storyteller: evil, stories: [{ question: evil, answer: FULL, link: LINK }], count: 1 }], ['invite', { organizer: evil, storyteller: evil, name: evil }]]) {
    const { html, text } = compose(sample, 'en', over)
    assert.doesNotMatch(html, /<b>|<img src=x|onerror=alert\(1\)>/, sample)
    if (sample !== 'invite') { // a name keeps only letters and spaces (mailName); a note and a question are kept as written
      assert.ok(html.includes(escapeHtml(evil)), sample)
      assert.ok(text.includes(evil), sample)
    }
  }
  assert.match(compose('welcome').html, /You tell the best stories\.<br>Always\./, 'the lines of a note stay lines')
  // an address that is not a web address makes no link
  const odd = compose('story', 'en', { link: 'javascript:alert(1)', stop: 'javascript:alert(2)' })
  assert.doesNotMatch(odd.html, /javascript:/)
  assert.match(plain(odd.html), /Stop these emails/)
  // quotes as each language writes them
  assert.match(compose('welcome', 'de').text, /„You tell the best stories\.\nAlways\.“\nMarta\n/)
})

test('what an answer holds: one whole sentence for each combination, with the plurals of the language', () => {
  const holds = (a, language = 'en') => compose('story', language, { answer: answer(a) }).text.split('\n\n')[3].split('\n')[1]?.replaceAll('\u00a0', ' ')
  assert.equal(holds({}), 'Written')
  assert.equal(holds({ voices: 1, seconds: 160 }), 'Written, with a voice recording (2 min 40 sec)')
  assert.equal(holds({ photos: 1 }), 'Written, with 1 photo')
  assert.equal(holds({ voices: 1, seconds: 160, photos: 1 }), 'Written, with a voice recording (2 min 40 sec) and 1 photo')
  assert.equal(holds({ text: false, voices: 1, seconds: 60 }), 'A voice recording (1 min)')
  assert.equal(holds({ text: false, voices: 1, seconds: 8, photos: 5 }), 'A voice recording (8 sec) and 5 photos')
  assert.equal(holds({ text: false, photos: 3 }), '3 photos')
  assert.equal(holds({ text: false }), undefined, 'nothing is known: no line')
  assert.deepEqual([1, 3, 5].map((photos) => holds({ text: false, photos }, 'pl')), ['1 zdjęcie', '3 zdjęcia', '5 zdjęć'])
  assert.equal(durationText(0, 'en'), '1\u00a0sec', 'a recording is never nothing')
  assert.equal(durationText(null, 'en'), '1\u00a0sec')
  for (const language of CODES) assert.match(durationText(160, language), /2.*40/)
  // a question that is gone leaves what the answer holds
  assert.match(compose('story', 'en', { question: '' }).text, /\n\nWritten, with a voice recording/)
})

test('the weekly summary: one word for each answer, one story, more than it lists, and a longer time than a week', () => {
  const kinds = [answer({ voices: 1, seconds: 5, photos: 1 }), answer({ photos: 2 }), answer({ text: false, photos: 2 }), answer({ text: false })]
  const list = kinds.map((a, i) => ({ question: i === 1 ? '' : `Question ${i}?`, answer: a, link: `${LINK}${i}` }))
  const { text, html } = compose('digest', 'en', { stories: list, count: 4 })
  assert.match(text, new RegExp(`Question 0\\?\nVoice\n${LINK}0\n\nA story\nWritten\n${LINK}1\n\nQuestion 2\\?\nPhoto\n${LINK}2\n\nQuestion 3\\?\n${LINK}3\n\nRead the new stories`))
  assert.match(html, /Here is what Rosa added|Here is what Agnes added/)
  const one = compose('digest of one story')
  assert.equal(one.subject, 'A new story from Agnes')
  assert.match(one.text, /1 new story from Agnes/)
  assert.match(one.text, /Read the new story\n/)
  assert.equal(preheaderOf(one.html), 'Agnes answered 1 question this week.')
  const many = compose('digest of a long time')
  assert.match(many.text, /40 new stories from Agnes/)
  assert.match(many.text, new RegExp(`And ${40 - DIGEST_MAX} more stories in Heirloom\\.`))
  assert.doesNotMatch(many.text + many.html, /this week/)
})

test('a family member\'s invitation says that the storyteller answers, or answered, only when it is true', async () => {
  const told = /Agnes answered one question at a time/, telling = /Agnes is answering one question at a time/, neither = /Heirloom is a family book/
  for (const [status, stories, right] of [
    ['awaiting', 0, neither], ['active', 0, telling], ['active', 1, telling], ['paused', 1, telling],
    ['stopped', 0, neither], ['stopped', 1, told], ['preserved', 0, neither], ['preserved', 1, told],
  ]) {
    const w = world()
    if (stories) w.arrive('s1')
    w.db.projectUpdate('p1', { status })
    await w.emails.invite(w.project(), { id: 'm1', name: 'Leo', email: 'leo@example.com', invited_at: 1 }, 'c'.repeat(43), CONTACT)
    const [mail] = w.mailer.sent
    for (const one of [told, telling, neither]) for (const part of [mail.text, plain(mail.html)]) assert.equal(one.test(part), one === right, `${status}, ${stories}: ${one}`)
    assert.doesNotMatch(mail.text, /\/stop\//)
  }
})

// ---- what the app gives the composer (createEmails over a real database)

function world({ canRecord } = {}) {
  const clock = { now: Date.UTC(2026, 5, 1) }
  const now = () => clock.now
  const db = openDb(':memory:', { now })
  const mailer = fakeMailer()
  const lines = []
  const line = (...a) => lines.push(JSON.stringify(a))
  const emails = createEmails({ db, mailer, publicUrl: 'https://heirloom.example', log: { info: line, warn: line, error: line }, now, canRecord })
  db.projectCreate({ id: 'p1', owner_id: 'u', storyteller_name: 'Agnes', storyteller_email: 'agnes@example.com', language: 'it', timezone: 'UTC', cadence: 'weekly', cadence_day: 0, cadence_hour: 10, theme_pack: 'open', status: 'active' })
  /** An answer in the database: `voice` seconds, `photos`, and one file still being uploaded, which is not part of it. */
  const arrive = (id, { text = 'Il segreto della nonna.', voice = null, photos = 0 } = {}) => {
    db.promptCreate({ id: `q-${id}`, project_id: 'p1', source: 'custom', question: `Domanda ${id}?`, period_key: id, sent_at: clock.now })
    db.storyCreate({ id, prompt_id: `q-${id}`, project_id: 'p1', text_original: text })
    const file = (n, kind, seconds, status = 'ready') => db.mediaCreate({ id: `${id}-${n}`, project_id: 'p1', prompt_id: `q-${id}`, kind, object_id: `obj-${id}-${n}`, content_type: 'x/y', size: 1, seconds, status })
    if (voice) file('v', 'audio', voice)
    for (let i = 0; i < photos; i++) file(`p${i}`, 'photo', null)
    file('r', 'photo', null, 'reserved')
    return [db.storyGet(id), db.promptGet(`q-${id}`)]
  }
  return { db, mailer, emails, clock, lines, arrive, project: () => db.projectGet('p1') }
}
const CONTACT = { email: 'marta@example.com', name: 'Marta', language: 'en' }

test('a new story: the question and what the answer holds go to the organizer in their language, never a word of the answer', async () => {
  const w = world()
  const [story, prompt] = w.arrive('s1', { voice: 160, photos: 1 })
  assert.equal((await w.emails.organizer(w.project(), CONTACT, { story, prompt })).status, 'sent')
  const [mail] = w.mailer.sent
  assert.equal(mail.language, 'en')
  assert.equal(mail.idempotencyKey, 'heirloom-story-s1')
  for (const part of [mail.text, plain(mail.html)]) {
    assert.match(part, /Domanda s1\?/)
    assert.match(part.replaceAll('\u00a0', ' '), /Written, with a voice recording \(2 min 40 sec\) and 1 photo/)
    assert.doesNotMatch(part, /segreto/)
  }
  assert.ok(mail.text.includes('/app/p/p1/s/s1') && linkIn(mail.text, 'stop') && mail.html.includes(linkIn(mail.text, 'stop')))
  assert.doesNotMatch(w.lines.join('\n'), /example\.com|Agnes|Marta|Domanda|\/stop\//, 'the log names the kind and the project only')
})

test('the weekly summary: the stories since the last one, newest first, and "this week" only when it is true', async () => {
  const w = world()
  w.arrive('old')
  w.clock.now += 1000
  const since = w.clock.now
  w.clock.now += DAY
  w.arrive('s1', { text: '', voice: 30 })
  w.clock.now += DAY
  w.arrive('s2')
  w.arrive('s3', { text: '' }) // only a file that never finished uploading: nothing to say about it
  w.clock.now += 5 * DAY
  await w.emails.organizer(w.project(), CONTACT, { count: w.db.storiesSince('p1', since), since })
  const [mail] = w.mailer.sent
  assert.equal(mail.subject, 'New stories from Agnes')
  assert.match(mail.text, /Domanda s2\?\nWritten\nhttps:\/\/heirloom\.example\/app\/p\/p1\/s\/s2\n\nDomanda s1\?\nVoice\n/)
  assert.match(mail.text, /Domanda s3\?\nhttps:/)
  assert.match(mail.text, /added this week/)
  assert.doesNotMatch(mail.text + mail.html, /Domanda old|segreto/)
  // the same stories in a summary that comes late (the mail server was down, or the emails were off): no longer "this week"
  w.clock.now += 4 * DAY
  await w.emails.organizer(w.project(), CONTACT, { count: w.db.storiesSince('p1', since), since })
  const [, slow] = w.mailer.sent
  assert.match(slow.text, /has added lately/)
  assert.doesNotMatch(slow.text + slow.html, /this week/)
  // the first summary of someone who chose it late: everything until now, and not "this week"
  for (let i = 0; i < DIGEST_MAX; i++) { w.clock.now += DAY; w.arrive(`n${i}`) }
  await w.emails.organizer(w.project(), CONTACT, { count: w.db.storiesSince('p1', 0), since: 0 })
  const late = w.mailer.sent[2]
  assert.match(late.text, /16 new stories from Agnes/)
  assert.match(late.text, /And 4 more stories/)
  assert.doesNotMatch(late.text + late.html, /this week/)
})

test('the storyteller\'s emails: their language, the links of the text in the HTML, and the voice only when files can be added', async () => {
  for (const on of [true, false]) {
    const w = world({ canRecord: () => on })
    w.db.projectUpdate('p1', { intro_note: 'Nonna, racconta!' })
    const [, prompt] = w.arrive('s1')
    await w.emails.prompt(w.project(), prompt)
    await w.emails.prompt(w.project(), prompt, { again: true })
    await w.emails.welcome({ ...w.project(), intro_note: 'Nonna, racconta!' }, 'Marta')
    for (const mail of w.mailer.sent) {
      assert.equal(mail.language, 'it')
      assert.match(mail.text, /^Ciao Agnes,\n/)
      for (const kind of ['s', 'stop']) assert.ok(linkIn(mail.text, kind) && mail.html.includes(linkIn(mail.text, kind)))
    }
    const tr = translatorFor('it')
    assert.equal(w.mailer.sent[0].text.includes(tr('mail.prompt.how_voice')), on)
    assert.equal(w.mailer.sent[1].text.includes(tr('mail.prompt.how_text')), !on)
    assert.match(w.mailer.sent[2].text, /“Nonna, racconta!”\nMarta\n/)
  }
})
