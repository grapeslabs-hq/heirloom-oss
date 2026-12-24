// What a project is and what may happen to it: the rules of the core loop, away from the HTTP routes. A project is one
// storyteller (a relative who has no account), set up by one organizer. Nothing recurring is sent before the storyteller
// confirms (double opt-in); every email carries a link that pauses or stops them; stopping is final on Heirloom's side.
//
// Status: awaiting (invited, not confirmed) -> active <-> paused; stopped (they chose to stop, or said not right now);
// preserved (In Memoriam: final, nothing is ever sent). `paused_by` says who paused: only the storyteller can restart their own pause.
import { randomBytes } from 'node:crypto'
import { newId } from './db.js'
import { LINK, isEmail, mailName } from './mail.js'
import { LANGS, THEME_PACKS, pickQuestion, questionText } from './questions.js'
import { CADENCES, validZone, nextOccurrence, periodKey } from './schedule-time.js'
import { matchLanguage } from './i18n.js'

const DAY = 86400e3
export const MAX_NOTE = 600
export const MAX_QUESTION = 400
export const MAX_STORY = 10_000
export const WELCOME_MAX = 3
export const WELCOME_GAP = DAY
/** The most emails a person may have sent to other people in a day (invitations to storytellers and to family). */
export const SENDS_PER_DAY = 20
export const MAX_STEERING = 400
/** The next question is drafted (and can be changed by the organizer) this long before it goes out. */
export const PREVIEW_AHEAD = 3 * DAY

const clean = (s, max) => Array.from(String(s ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('')
/** Free text that may have paragraphs (a note, a question, a story): control characters out, line breaks kept. */
const clip = (s, max) => Array.from(String(s ?? '').replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').replace(/\u2028|\u2029/g, '\n').trim()).slice(0, max).join('')
export { clean, clip }

const whole = (v, lo, hi, dflt) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : dflt }

export function createProjects({ db, emails, log, adaptive, ai, maxProjects = 10, now = Date.now }) {

  /** Reads and checks the new-project form. { value } or { errors: [field, ...] }. */
  function readForm(form) {
    const errors = []
    const name = mailName(form.get('name'), { max: 60 })
    if (!name) errors.push('name')
    const email = String(form.get('email') || '').trim().toLowerCase()
    if (!isEmail(email)) errors.push('email')
    const language = LANGS.includes(form.get('language')) ? form.get('language') : null
    if (!language) errors.push('language')
    const timezone = String(form.get('timezone') || '').trim()
    if (!validZone(timezone)) errors.push('timezone')
    const cadence = CADENCES.includes(form.get('cadence')) ? form.get('cadence') : null
    if (!cadence) errors.push('cadence')
    const day = cadence === 'monthly' ? whole(form.get('monthday'), 1, 28, null) : whole(form.get('day'), 0, 6, null)
    if (day === null) errors.push('day')
    const hour = whole(form.get('hour'), 6, 21, 10)
    const theme = THEME_PACKS.includes(form.get('theme')) ? form.get('theme') : null
    if (!theme) errors.push('theme')
    const note = clip(form.get('note'), MAX_NOTE + 1)
    if (note.length > MAX_NOTE || LINK.test(note)) errors.push('note')
    const avoid = String(form.get('avoid') || '').split(/\n|;/).map((s) => clean(s, 60)).filter(Boolean).slice(0, 10)
    const relationship = clean(form.get('relationship'), 40)
    if (LINK.test(relationship) || relationship.includes('@')) errors.push('relationship')
    const steering = clip(form.get('steering'), MAX_STEERING + 1)
    if (steering.length > MAX_STEERING) errors.push('steering')
    const adaptiveChoice = form.has('adaptive_set') ? (form.get('adaptive') === '1' ? 1 : 0) : null
    return errors.length ? { errors } : { value: { name, email, language, timezone, cadence, day, hour, theme, note, avoid, relationship, steering, adaptive: adaptiveChoice } }
  }

  /** Creates the project and sends the invitation. { ok, id, mail } or { error }. `owner`: { sub, name, language }. */
  async function create(owner, input) {
    if (db.user(owner.sub)?.organizer === 0) return { error: 'reader' } // an account made from a family invitation
    if (db.projectCountOf(owner.sub) >= maxProjects) return { error: 'limit' }
    const v = input
    const id = newId()
    db.projectCreate({ id, owner_id: owner.sub, storyteller_name: v.name, relationship: v.relationship, storyteller_email: v.email, language: v.language, timezone: v.timezone, cadence: v.cadence, cadence_day: v.day, cadence_hour: v.hour, theme_pack: v.theme, avoid_topics: JSON.stringify(v.avoid), intro_note: v.note, status: 'awaiting' })
    db.projectUpdate(id, { adaptive: v.adaptive === 0 ? 0 : 1, steering: v.steering || '' })
    log.info('a project was created', { event: 'project.created', project: id })
    const mail = await sendWelcome(id, owner.name)
    return { ok: true, id, mail: mail.status }
  }

  /** The invitation again (once a day, three times at most). { status } of the email, or { error: 'wait' | 'gone' }. */
  async function sendWelcome(id, organizerName) {
    const project = db.projectGet(id)
    if (!project || project.status !== 'awaiting') return { error: 'gone' }
    if (project.welcome_count >= WELCOME_MAX || (project.welcome_sent_at && now() - project.welcome_sent_at < WELCOME_GAP)) return { error: 'wait' }
    if (db.sendsToday(project.owner_id) >= SENDS_PER_DAY) return { error: 'wait' }
    // Counted before the send, so that requests sent at once cannot all pass the limits; given back if nothing went out.
    db.noteSend(project.owner_id)
    db.projectUpdate(id, { welcome_sent_at: now(), welcome_count: project.welcome_count + 1 })
    const r = await emails.welcome(project, organizerName)
    if (r.status === 'skipped') db.unnoteSend(project.owner_id)
    if (r.status !== 'sent') db.projectUpdate(id, { welcome_sent_at: project.welcome_sent_at, welcome_count: project.welcome_count })
    return { status: r.status }
  }

  const firstDue = (p, after) => nextOccurrence({ after, tz: p.timezone, cadence: p.cadence, day: p.cadence_day, hour: p.cadence_hour })

  /** The next unsent question of an active project, from the bank (made when first asked for: the organizer can change it until it is sent). */
  function nextPrompt(project) {
    const queued = db.promptQueued(project.id)
    if (queued) return queued
    if (project.status !== 'active' || !project.next_prompt_at) return null
    const used = db.questionIdsUsed(project.id)
    const q = pickQuestion({ theme: project.theme_pack, lang: project.language, used, avoid: JSON.parse(project.avoid_topics || '[]') })
    const key = periodKey(project.timezone, project.next_prompt_at)
    const row = { id: newId(), project_id: project.id, source: 'bank', question_id: q.id, question: q.text, period_key: key, scheduled_at: project.next_prompt_at }
    db.promptCreate(row)
    return db.promptByPeriod(project.id, key)
  }

  const aiRow = (project, d) => ({ source: 'ai', question_id: null, question: d.question, topic_tag: d.topic, note: d.note || null, period_key: periodKey(project.timezone, project.next_prompt_at), scheduled_at: project.next_prompt_at })

  /**
   * The question that goes out next, made now: the one already queued, else one written by the AI from the last
   * answers (when the project asks for it and the AI answers), else the next one of the bank. Never fails:
   * a Sunday is never dropped for the AI. Called by the scheduler 3 days ahead and at send time.
   */
  async function prepare(project) {
    const queued = db.promptQueued(project.id)
    if (queued) return queued
    if (project.status !== 'active' || !project.next_prompt_at) return null
    if (project.adaptive && ai.enabled()) {
      const d = await adaptive.nextQuestion(project)
      if (d) {
        const row = { id: newId(), project_id: project.id, ...aiRow(project, d) }
        if (db.promptCreate(row)) return db.promptByPeriod(project.id, row.period_key)
      }
    }
    return nextPrompt(project)
  }

  /**
   * What the organizer sees as the next question: { prompt } (the one queued or made now), or { later: true } (an AI question
   * is drafted 3 days before it goes out).
   */
  async function upcoming(project) {
    const queued = db.promptQueued(project.id)
    if (queued) return { prompt: queued }
    if (project.status !== 'active' || !project.next_prompt_at) return { prompt: null }
    if (await adaptive.eligible(project)) {
      return project.next_prompt_at - now() <= PREVIEW_AHEAD ? { prompt: await prepare(project) } : { prompt: null, later: true }
    }
    return { prompt: nextPrompt(project) }
  }

  /** The organizer asks for a new AI question now (Regenerate, or Preview before the draft day). { ok } or { error }. */
  async function regenerate(project) {
    if (project.status !== 'active' || !project.next_prompt_at) return { error: 'gone' }
    if (!ai.enabled()) return { error: 'off' }
    if (!project.adaptive) return { error: 'off' }
    if (!db.storyCount(project.id)) return { error: 'no_answers' }
    const d = await adaptive.nextQuestion(project)
    if (!d) return { error: 'unavailable' }
    const queued = db.promptQueued(project.id)
    if (queued) db.promptUpdate(queued.id, { source: 'ai', question_id: null, question: d.question, topic_tag: d.topic, note: d.note || null })
    else db.promptCreate({ id: newId(), project_id: project.id, ...aiRow(project, d) })
    return { ok: true }
  }

  /** The organizer's own question for the next send. */
  function setCustomQuestion(project, text) {
    const q = clip(text, MAX_QUESTION + 1)
    if (!q || q.length > MAX_QUESTION || LINK.test(q)) return { error: 'question' }
    const prompt = nextPrompt(project)
    if (!prompt || prompt.sent_at) return { error: 'gone' }
    db.promptUpdate(prompt.id, { source: 'custom', question_id: null, question: q, topic_tag: null, note: null })
    return { ok: true }
  }

  /** Another question from the bank for the next send (the organizer's, or the storyteller's "ask me something else"). */
  function swapQuestion(project, prompt) {
    if (!prompt || prompt.sent_at && prompt.answered_at) return { error: 'gone' }
    const used = [...db.questionIdsUsed(project.id), ...(prompt.question_id ? [prompt.question_id] : [])]
    const q = pickQuestion({ theme: project.theme_pack, lang: project.language, used, avoid: JSON.parse(project.avoid_topics || '[]') })
    db.promptUpdate(prompt.id, { source: 'bank', question_id: q.id, question: q.text, topic_tag: null, note: null })
    return { ok: true, question: q.text }
  }

  /** The storyteller said yes. Returns { prompt } (the question to answer now) when they chose to start at once. */
  function confirm(project, { large = false, nudge = false, day, answerNow = false }) {
    if (project.status !== 'awaiting') return { error: 'state' }
    const p = { ...project }
    const d = whole(day, p.cadence === 'monthly' ? 1 : 0, p.cadence === 'monthly' ? 28 : 6, null)
    if (d !== null) p.cadence_day = d // the storyteller's own day (the cadence stays the organizer's choice)
    const t = now()
    const changes = { status: 'active', paused_by: null, confirmed_at: t, large_text: large ? 1 : 0, nudge: nudge ? 1 : 0, cadence_day: p.cadence_day, next_prompt_at: firstDue(p, answerNow ? t + DAY : t) }
    db.projectUpdate(project.id, changes)
    db.tokenRevoke(project.id, ['welcome'])
    log.info('a storyteller confirmed', { event: 'project.confirmed', project: project.id })
    if (!answerNow) return { ok: true }
    const q = pickQuestion({ theme: project.theme_pack, lang: project.language, used: db.questionIdsUsed(project.id), avoid: JSON.parse(project.avoid_topics || '[]') })
    const row = { id: newId(), project_id: project.id, source: 'bank', question_id: q.id, question: q.text, period_key: periodKey(project.timezone, t), scheduled_at: t, sent_at: t }
    db.promptCreate(row)
    return { ok: true, prompt: db.promptByPeriod(project.id, row.period_key) }
  }

  /** "Not right now": nothing is ever sent. */
  function decline(project) {
    if (project.status !== 'awaiting') return { error: 'state' }
    db.projectUpdate(project.id, { status: 'stopped', paused_by: 'declined', next_prompt_at: null })
    db.tokenRevoke(project.id, ['welcome'])
    log.info('a storyteller declined', { event: 'project.declined', project: project.id })
    return { ok: true }
  }

  /** Pause by `by` ('organizer' or 'storyteller'). */
  function pause(project, by) {
    if (project.status !== 'active') return { error: 'state' }
    db.projectUpdate(project.id, { status: 'paused', paused_by: by })
    return { ok: true }
  }
  function resume(project, by) {
    if (project.status !== 'paused' || project.paused_by !== by) return { error: 'state' }
    db.projectUpdate(project.id, { status: 'active', paused_by: null, next_prompt_at: firstDue(project, now()) })
    db.tokenRevoke(project.id, ['stop']) // old stop links are replaced by those of the next emails
    return { ok: true }
  }
  /** The storyteller stops the emails for good. */
  function stop(project) {
    if (['stopped', 'preserved'].includes(project.status)) return { ok: true }
    db.projectUpdate(project.id, { status: 'stopped', paused_by: 'storyteller', next_prompt_at: null })
    db.tokenRevoke(project.id, ['welcome', 'prompt'])
    log.info('a storyteller stopped the emails', { event: 'project.stopped', project: project.id })
    return { ok: true }
  }

  /**
   * In Memoriam: the storyteller has passed away. Every question not yet sent goes, every link that was
   * emailed to them stops working, nothing is ever sent to them again, and the project is kept as it is (status preserved: no
   * "next question" anywhere). Reading, playing, downloading, family links and printed QR codes are untouched. Final.
   */
  function memoriam(project) {
    if (project.status === 'preserved') return { ok: true }
    const queued = db.promptQueued(project.id)
    if (queued) db.promptDelete(queued.id)
    db.projectUpdate(project.id, { status: 'preserved', paused_by: null, next_prompt_at: null, memoriam_at: now() })
    db.tokenRevoke(project.id, ['welcome', 'prompt', 'stop'])
    log.info('a project was kept in memoriam', { event: 'project.memoriam', project: project.id })
    return { ok: true }
  }

  /** The organizer's settings (cadence, zone, language, topics to skip, notification). { ok } or { errors }. */
  function updateSettings(project, form) {
    const merged = new URLSearchParams(form)
    merged.set('name', project.storyteller_name); merged.set('email', project.storyteller_email)
    merged.set('relationship', project.relationship); merged.set('note', project.intro_note)
    if (!merged.has('steering')) merged.set('steering', '')
    const r = readForm(merged)
    if (r.errors?.some((e) => ['language', 'timezone', 'cadence', 'day', 'theme', 'steering'].includes(e))) return { errors: r.errors }
    const v = r.value
    const notify = ['instant', 'weekly', 'off'].includes(form.get('notify')) ? form.get('notify') : project.notify
    const scheduleChanged = v.cadence !== project.cadence || v.day !== project.cadence_day || v.hour !== project.cadence_hour || v.timezone !== project.timezone
    const changes = { language: v.language, timezone: v.timezone, cadence: v.cadence, cadence_day: v.day, cadence_hour: v.hour, theme_pack: v.theme, avoid_topics: JSON.stringify(v.avoid), notify }
    if (form.has('steering')) changes.steering = clip(form.get('steering'), MAX_STEERING)
    if (v.adaptive !== null) changes.adaptive = v.adaptive
    if (project.status === 'active' && scheduleChanged) {
      const queued = db.promptQueued(project.id)
      changes.next_prompt_at = firstDue({ ...project, ...changes }, now())
      if (queued) db.promptDelete(queued.id) // asked for again, for the new date
    }
    db.projectUpdate(project.id, changes)
    return { ok: true }
  }

  /** A story arrived: from the storyteller's answer to `prompt`. */
  function receiveStory(project, prompt, text) {
    const story = { id: newId(), prompt_id: prompt.id, project_id: project.id, text_original: text }
    db.storyCreate(story)
    db.promptUpdate(prompt.id, { answered_at: now() })
    db.draftDel(prompt.id)
    log.info('a story was received', { event: 'story.received', project: project.id })
    return db.storyGet(story.id)
  }

  return { readForm, create, sendWelcome, nextPrompt, prepare, upcoming, regenerate, setCustomQuestion, swapQuestion, confirm, decline, pause, resume, stop, memoriam, updateSettings, receiveStory, firstDue, questionText }
}
