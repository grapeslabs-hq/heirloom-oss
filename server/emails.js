// The emails Heirloom sends, and nothing else: the invitation, the question, one gentle reminder, and the organizer's
// notice of a new story (at once, or a weekly summary), and a family member's invitation. Each is in the language of the
// person it goes to, as HTML in Heirloom's look (server/mail-html.js) and as plain text with the same words in the same
// order; the mailer (server/mail.js) signs the text. A storyteller's email carries the link to answer and the link to
// pause or stop; the organizer's carries the link that stops notifications, the question and what the answer holds (words, a
// voice recording, photos), never the answer itself. No log line holds an address, a name or any text: `mail.sent`,
// `mail.failed` and `mail.skipped` say only which kind of email and for which project.
import { translatorFor, matchLanguage } from './i18n.js'
import { greeting, mailName } from './mail.js'
import { digestHtml, inviteHtml, questionHtml, storyHtml, welcomeHtml } from './mail-html.js'
import { issue } from './tokens.js'

const DAY = 86400e3
/** The most questions a summary lists; the others are a number. */
export const DIGEST_MAX = 12

/** The first line of the question, for a subject: short and on one line. */
const oneLine = (s, max = 110) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > max ? `${Array.from(t).slice(0, max - 1).join('')}…` : t }

/** A date as people say it in `lang`, in the zone given. */
export const dateText = (at, lang, tz = 'UTC', options = { weekday: 'long', day: 'numeric', month: 'long' }) => {
  try { return new Intl.DateTimeFormat(lang, { timeZone: tz, ...options }).format(new Date(at)) } catch { return new Date(at).toISOString().slice(0, 10) }
}

/** How long a voice recording is, as people write it in `lang`: "2 min 40 sec", never broken over two lines. */
export const durationText = (seconds, lang) => {
  const s = Math.max(1, Math.round(Number(seconds) || 0))
  const unit = (n, u) => new Intl.NumberFormat(lang, { style: 'unit', unit: u, unitDisplay: 'short' }).format(n)
  const parts = [s >= 60 && unit(Math.floor(s / 60), 'minute'), s % 60 > 0 && unit(s % 60, 'second')].filter(Boolean)
  return new Intl.ListFormat(lang, { type: 'unit', style: 'narrow' }).format(parts).replaceAll(' ', '\u00a0')
}

/** What an answer holds, in one whole sentence for each combination; '' when it holds nothing. `a`: { text, voices, seconds, photos }. */
const holdsText = (tr, lang, a) => {
  const what = [a.text && 'text', a.voices > 0 && 'voice', a.photos > 0 && 'photos'].filter(Boolean).join('_')
  return what ? tr(`mail.organizer.story.holds.${what}`, { duration: durationText(a.seconds, lang), count: a.photos }) : ''
}
/** The one word next to a question in the weekly summary: a voice counts first, then words, then photos. */
const kindText = (tr, a) => (a.voices > 0 ? tr('mail.organizer.digest.voice') : a.text ? tr('mail.organizer.digest.written') : a.photos > 0 ? tr('mail.organizer.digest.photo') : '')

/**
 * The email of one kind, in `language`: { subject, text, html, language }. `p` holds what it needs, as it is stored:
 * `name` (who it goes to) and `link` always, `stop` (the link that stops the emails) for every kind but `invite`, and
 * - welcome: `organizer`, `note`;
 * - prompt, nudge: `question`, and `voice`, whether an answer can be recorded now;
 * - story: `storyteller`, `question`, `answer` ({ text: whether there are words, voices, seconds, photos }: never the words);
 * - digest: `storyteller`, `count`, `stories` (the newest, at most DIGEST_MAX: { question, answer, link }), `week`, whether
 *   all of them arrived in the last days;
 * - invite: `organizer`, `storyteller`, `stage`: 'telling', 'told' when the storyteller answers no more questions, or 'new' while
 *   nothing was answered or agreed to, when the email says only what Heirloom is.
 */
export function composeEmail(kind, language, p) {
  const tr = translatorFor(language)
  const person = (name) => mailName(name, { fallback: tr('mail.someone') })
  const own = mailName(p.name)
  const hello = greeting(language, own)
  /** The answer: the text is the blocks in the order the HTML shows them, each link under the words of its button. */
  const email = (subject, html, blocks) => ({ subject, text: blocks.flat().filter(Boolean).join('\n\n'), html: html({ language, subject, greeting: hello }), language })
  const written = ({ label, href }) => `${label}\n${href}`
  const stopLink = (text) => ({ foot: { text, href: p.stop }, text: `${text.replaceAll('*', '')}\n${p.stop}` })

  if (kind === 'welcome') {
    const organizer = person(p.organizer)
    const subject = tr('mail.welcome.subject', { organizer })
    const intro = tr('mail.welcome.intro', { organizer })
    const note = p.note ? { text: tr('mail.quote', { text: p.note }), from: organizer } : null
    const action = { label: tr('mail.welcome.open'), href: p.link }
    const after = tr('mail.welcome.nothing')
    const stop = stopLink(tr('mail.welcome.decline'))
    return email(subject, (base) => welcomeHtml({ ...base, preheader: tr('mail.welcome.preheader'), picture: tr('mail.welcome.picture'), title: subject, intro, note, action, after, foot: [stop.foot] }),
      [hello, subject, intro, note && `${note.text}\n${note.from}`, written(action), after, stop.text])
  }

  if (kind === 'prompt' || kind === 'nudge') {
    const lead = kind === 'nudge' ? tr('mail.nudge.lead') : tr('mail.prompt.lead')
    const preheader = kind === 'prompt' && own ? tr('mail.prompt.preheader', { name: own }) : lead
    const action = { label: tr('mail.prompt.open'), href: p.link }
    const how = `${p.voice ? tr('mail.prompt.how_voice') : tr('mail.prompt.how_text')}\n${tr('mail.prompt.no_account')}`
    const wait = kind === 'prompt' ? tr('mail.prompt.wait') : '' // the reminder starts with it
    const stop = stopLink(`*${tr('mail.stop')}*`)
    return email(oneLine(p.question), (base) => questionHtml({ ...base, preheader, lead, question: p.question, action, how, foot: [wait, stop.foot].filter(Boolean) }),
      [hello, lead, p.question, written(action), how, wait, stop.text])
  }

  if (kind === 'invite') {
    const names = { organizer: person(p.organizer), name: person(p.storyteller) }
    const subject = tr('mail.invite.subject', names)
    const intro = p.stage === 'new' ? tr('mail.invite.intro_new') : p.stage === 'told' ? tr('mail.invite.intro_told', { name: names.name }) : tr('mail.invite.intro', { name: names.name })
    const action = { label: tr('mail.invite.open'), href: p.link }
    const after = tr('mail.invite.how')
    return email(subject, (base) => inviteHtml({ ...base, preheader: tr('mail.invite.preheader'), picture: tr('mail.invite.picture'), title: subject, intro, action, after }),
      [hello, subject, intro, written(action), after])
  }

  const name = person(p.storyteller)
  const stop = stopLink(`*${tr('mail.organizer.stop')}*`)
  if (kind === 'story') {
    const subject = tr('mail.organizer.story.subject', { name })
    const lead = tr('mail.organizer.story.lead', { name })
    const holds = holdsText(tr, language, p.answer)
    const action = { label: tr('mail.organizer.story.open', { name }), href: p.link }
    return email(subject, (base) => storyHtml({ ...base, preheader: lead, picture: tr('mail.organizer.story.picture'), title: subject, lead, question: p.question, holds, action, foot: [stop.foot] }),
      [hello, subject, lead, [p.question, holds].filter(Boolean).join('\n'), written(action), stop.text])
  }
  if (kind !== 'digest') throw new Error(`no email of kind ${kind}`)

  const { count } = p
  const title = tr('mail.organizer.digest.title', { name, count })
  const lead = p.week ? tr('mail.organizer.digest.lead_week', { name }) : tr('mail.organizer.digest.lead', { name })
  const stories = p.stories.map((s) => ({ question: s.question ? oneLine(s.question, 160) : tr('reader.untitled'), kind: kindText(tr, s.answer), href: s.link }))
  const rest = count - stories.length
  const more = rest > 0 ? tr('mail.organizer.digest.more', { count: rest }) : ''
  const action = { label: tr('mail.organizer.digest.open', { count }), href: p.link }
  return email(tr('mail.organizer.digest.subject', { name, count }), (base) => digestHtml({ ...base, preheader: p.week ? tr('mail.organizer.digest.preheader', { name, count }) : lead, title, lead, stories, more, action, foot: [stop.foot] }),
    [hello, title, lead, stories.map((s) => [s.question, s.kind, s.href].filter(Boolean).join('\n')), more, written(action), stop.text])
}

/**
 * The emails about an account (server/auth.js), in `language`: kind 'verify' (confirm the address), 'reset' (a new
 * password) or 'exists' (someone signed up with an address that has an account). `p.link`: the address to open.
 */
export function composeAccountEmail(kind, language, p) {
  const tr = translatorFor(language)
  const subject = tr(`mail.${kind}.subject`)
  const intro = tr(`mail.${kind}.text`)
  const action = { label: tr(`mail.${kind}.button`), href: p.link }
  const after = tr(`mail.${kind}.after`)
  const hello = greeting(language, '')
  const html = welcomeHtml({ language, subject, preheader: intro, picture: subject, title: subject, greeting: hello, intro, note: null, action, after, foot: [] })
  return { subject, text: [hello, subject, intro, `${action.label}\n${action.href}`, after].join('\n\n'), html, language }
}

/** `canRecord(project)`: whether its storyteller can record a voice memo now (files are on and there is room). */
export function createEmails({ db, mailer, publicUrl, log, now = Date.now, canRecord = () => false }) {
  const link = (path) => `${publicUrl}${path}`

  async function deliver({ kind, project, to, email, key }) {
    let r
    try { r = await mailer.send({ to, ...email, idempotencyKey: key }) } catch (e) { r = { status: 'failed' }; log.error('an email could not be sent', { event: 'mail.failed', kind, project: project.id, err: e }) }
    const event = r.status === 'sent' ? 'mail.sent' : r.status === 'skipped' ? 'mail.skipped' : 'mail.failed'
    const say = r.status === 'sent' ? log.info : r.status === 'skipped' ? log.info : log.warn
    say.call(log, `an email: ${r.status}`, { event, kind, project: project.id, status: r.status })
    return r
  }

  /** A new private link of `kind` for the project, as an address. */
  const issued = (path, project, kind, prompt = null) => link(`${path}${issue(db, { project: project.id, kind, prompt, now: now() })}`)

  return {
    /** The invitation with its private link (a new link; the one before stops working). */
    async welcome(project, organizerName) {
      db.tokenRevoke(project.id, ['welcome'])
      const email = composeEmail('welcome', project.language, {
        name: project.storyteller_name, organizer: organizerName, note: project.intro_note,
        link: issued('/s/', project, 'welcome'), stop: issued('/stop/', project, 'stop'),
      })
      return deliver({ kind: 'welcome', project, to: project.storyteller_email, email, key: `heirloom-welcome-${project.id}-${project.welcome_count + 1}` })
    },

    /** The question, with a link to answer it. `again`: the one gentle reminder (a new answer link, the old one still works). */
    async prompt(project, prompt, { again = false } = {}) {
      const kind = again ? 'nudge' : 'prompt'
      const email = composeEmail(kind, project.language, {
        name: project.storyteller_name, question: prompt.question, voice: canRecord(project),
        link: issued('/s/', project, 'prompt', prompt.id), stop: issued('/stop/', project, 'stop'),
      })
      return deliver({ kind, project, to: project.storyteller_email, email, key: `heirloom-${kind}-${prompt.id}-${again ? now() : 0}` })
    },

    /**
     * A family member's invitation (Family Circle), in the organizer's language: who invites, to read whose stories, and the link
     * that lets them sign in (or make their account) and joins them. Only the member's own address is used.
     */
    async invite(project, member, raw, organizer) {
      const over = ['stopped', 'preserved'].includes(project.status) // In Memoriam above all: never "is answering"
      const email = composeEmail('invite', matchLanguage(organizer.language || '') || 'en', {
        name: member.name, organizer: organizer.name, storyteller: project.storyteller_name, link: link(`/invite/${raw}`),
        // The family can be invited before the storyteller said yes, and after a no: nothing is said about answers then.
        stage: (over || project.status === 'awaiting') && !db.storyCount(project.id) ? 'new' : over ? 'told' : 'telling',
      })
      return deliver({ kind: 'invite', project, to: member.email, email, key: `heirloom-invite-${member.id}-${member.invited_at}` })
    },

    /** To the organizer: a story arrived (`story`), or the weekly summary (`count` stories after `since`). Their language, not the storyteller's. */
    async organizer(project, contact, { story = null, count = 0, since = 0, prompt = null }) {
      if (!contact?.email) return { status: 'skipped' }
      const language = matchLanguage(contact.language || '') || 'en'
      const people = { name: contact.name, storyteller: project.storyteller_name }
      const stop = issued('/stop/', project, 'digest')
      if (story) {
        const files = story.prompt_id ? db.mediaOfPrompt(story.prompt_id) : []
        const audio = files.filter((m) => m.kind === 'audio')
        const answer = { text: Boolean(story.text_original), voices: audio.length, seconds: audio.reduce((n, m) => n + (m.seconds || 0), 0), photos: files.filter((m) => m.kind === 'photo').length }
        const email = composeEmail('story', language, { ...people, question: prompt?.question || '', answer, link: link(`/app/p/${project.id}/s/${story.id}`), stop })
        return deliver({ kind: 'story', project, to: contact.email, email, key: `heirloom-story-${story.id}` })
      }
      const rows = db.answersSince(project.id, since, DIGEST_MAX)
      const email = composeEmail('digest', language, {
        ...people, count, link: link(`/app/p/${project.id}`), stop,
        week: rows.length === count && rows.every((r) => now() - r.created_at <= 8 * DAY),
        stories: rows.map((r) => ({ question: r.question || '', answer: { text: r.has_text === 1, voices: r.voices, seconds: r.seconds, photos: r.photos }, link: link(`/app/p/${project.id}/s/${r.id}`) })),
      })
      return deliver({ kind: 'digest', project, to: contact.email, email, key: `heirloom-digest-${project.id}-${now()}` })
    },
  }
}
