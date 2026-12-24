// What the AI does for Heirloom (server/lib/ai.js, when AI_BASE_URL and AI_MODEL are
// set): the next question from the last answers, a light cleanup of a story, and a translation. One call each, single-shot
// JSON with a schema, counted against the ORGANIZER's daily limit (AI_DAILY_REQUESTS_PER_PERSON). Nothing here logs a
// prompt, a story or an answer: only the event and a reason. A failure is never an error to anyone: the question falls
// back to the curated bank, and the tools say "not now".
//
// The rules the prompts carry: never change facts, names, dialect or feeling; never push on grief, illness, trauma or money,
// or on anything the organizer asked to skip; never ask a leading or invasive question; never pretend to be the organizer.
import { clean, clip, MAX_QUESTION } from './projects.js'
import { touchesAvoided, LANGS } from './questions.js'
import { LINK } from './mail.js'

const STORY_CHARS = 6000 // of each of the last two answers: 12,000 at most
const NAMES = new Intl.DisplayNames(['en'], { type: 'language' })
const languageName = (code) => { try { return NAMES.of(code) } catch { return code } }

const SAFETY = `Rules you must follow:
- Never change facts, names, dates, places, slang, dialect or emotional wording in anything you are given.
- Never push on grief, illness, trauma, money problems or anything on the "avoid" list; never ask a leading or invasive question.
- Never pretend to be the organizer: do not write "you told me"; write "in your last note you mentioned" if you must refer back.
- Be warm and plain, as a thoughtful grandchild would ask. No lists, no quiz, no more than one question.
- Reply in the requested language only.`

const SCHEMAS = {
  next_question: { type: 'object', additionalProperties: false, required: ['question', 'context_note_for_organizer', 'topic_tag', 'reason'], properties: { question: { type: 'string' }, context_note_for_organizer: { type: 'string' }, topic_tag: { type: 'string' }, reason: { type: 'string' } } },
  light_cleanup: { type: 'object', additionalProperties: false, required: ['cleaned_text', 'changes_summary'], properties: { cleaned_text: { type: 'string' }, changes_summary: { type: 'array', items: { type: 'string' } } } },
  translate_story: { type: 'object', additionalProperties: false, required: ['translated_text', 'idiom_notes'], properties: { translated_text: { type: 'string' }, idiom_notes: { type: 'array', items: { type: 'string' } } } },
}

export function createAdaptive({ ai, db, log = console }) {
  const text = (story) => story.text_edited ?? story.text_original

  /** Why the AI was not used, for the log (never anything someone wrote). */
  const fallback = (project, reason) => { log.info('the question bank was used instead of the AI', { event: 'ai.fallback', project: project.id, reason }); return null }

  /** Whether the next question could be written by the AI now (before any call): on, the organizer's choice, an answer to read. */
  async function eligible(project) {
    return Boolean(project.adaptive && ai.enabled() && db.storyCount(project.id) > 0)
  }

  /**
   * The next question for `project`, written from the last answers: { question, note, topic } or null (then the caller takes
   * the bank).
   */
  async function nextQuestion(project) {
    if (!project.adaptive) return fallback(project, 'organizer_off')
    if (!ai.enabled()) return fallback(project, 'off')
    const stories = db.storiesOf(project.id)
    if (!stories.length) return fallback(project, 'no_answers')
    const avoid = JSON.parse(project.avoid_topics || '[]')
    const prompts = db.promptsOf(project.id)
    const asked = prompts.filter((p) => p.sent_at)
    const tags = [...new Set(prompts.map((p) => p.topic_tag).filter(Boolean))].slice(-30)
    const recent = stories.slice(-2).map((s) => Array.from(text(s)).slice(0, STORY_CHARS).join(''))
    const language = languageName(project.language)
    const user = [
      `Storyteller: ${project.storyteller_name}${project.relationship ? ` (${project.relationship})` : ''}. Language: ${language}. Theme: ${project.theme_pack}.`,
      avoid.length ? `Avoid these topics completely: ${avoid.join('; ')}.` : 'No topics to avoid were given.',
      project.steering ? `The organizer's note on what to explore: ${project.steering}` : '',
      tags.length ? `Topics already covered: ${tags.join(', ')}.` : '',
      asked.length ? `Questions already asked (do not repeat or rephrase): ${asked.slice(-20).map((p) => `"${Array.from(p.question).slice(0, 100).join('')}"`).join(' ')}` : '',
      `The most recent answers, oldest first:\n${recent.map((r, i) => `--- answer ${i + 1} ---\n${r}`).join('\n')}`,
      `Write the next question, in ${language}, that moves to a new part of their life or warmly follows one thread of the last answer. Give a short topic_tag in English (one or two words), a one-line context_note_for_organizer in plain English saying what the question builds on, and a one-line reason.`,
    ].filter(Boolean).join('\n\n')
    const r = await ai.llm.complete({
      userID: project.owner_id, maxOutputTokens: 500,
      messages: [{ role: 'system', content: `You write the next question for a weekly family-memories interview.\n${SAFETY}` }, { role: 'user', content: user }],
      output: { type: 'json_schema', name: 'next_question', schema: SCHEMAS.next_question },
    })
    if (!r.ok) return fallback(project, r.kind || 'unavailable')
    const question = clip(r.output?.question, MAX_QUESTION + 1)
    // A bad answer is never used: empty, too long, with a link, or on a topic the organizer asked to skip.
    if (!question || question.length > MAX_QUESTION || LINK.test(question) || touchesAvoided(question, avoid) || /\n/.test(question)) return fallback(project, 'invalid')
    return { question, note: clean(r.output?.context_note_for_organizer, 300), topic: clean(r.output?.topic_tag, 40).toLowerCase() || null }
  }

  function failed(r) {
    log.info('the AI did not answer a tool', { event: 'ai.failed', kind: r.kind || 'unavailable' })
    if (r.kind === 'limit_reached') return { error: r.scope === 'total_day' ? 'limit_all' : 'limit' }
    return { error: 'unavailable' }
  }

  /**
   * Light cleanup of a story's text. { ok, text, changes } or { error }: 'off', 'limit' (the person's daily AI limit),
   * 'limit_all' (the daily limit of everyone together), 'unavailable', 'invalid' (the answer changed too much to trust).
   */
  async function tidy(project, story, userID) {
    if (!ai.enabled()) return { error: 'off' }
    const input = text(story)
    const r = await ai.llm.complete({
      userID, purpose: 'light_cleanup', language: project.language, maxOutputTokens: Math.min(8000, Math.ceil(input.length / 2) + 400),
      messages: [{ role: 'system', content: `You tidy the punctuation, capitalisation and paragraph breaks of a story told by a relative, and nothing else.\n${SAFETY}\nKeep every word of the story unless it is an obvious typing slip; never add or remove a sentence.` }, { role: 'user', content: `Language: ${languageName(project.language)}.\n\n${input}` }],
      output: { type: 'json_schema', name: 'light_cleanup', schema: SCHEMAS.light_cleanup },
    })
    if (!r.ok) return failed(r)
    const out = clip(r.output?.cleaned_text, 10_000)
    // Never trust a "cleanup" that rewrites: the length must stay close (it only moves punctuation and line breaks).
    const ratio = out.length / Math.max(1, input.length)
    if (!out || ratio < 0.85 || ratio > 1.15) { log.info('a cleanup was refused as too different', { event: 'ai.refused_output', purpose: 'light_cleanup' }); return { error: 'invalid' } }
    return { ok: true, text: out, changes: (Array.isArray(r.output?.changes_summary) ? r.output.changes_summary : []).slice(0, 8).map((c) => clean(c, 120)).filter(Boolean) }
  }

  /** A translation of the story into `target` (one of the ten languages). { ok, text, notes, language } or { error }. */
  async function translate(project, story, target, userID) {
    if (!LANGS.includes(target)) return { error: 'invalid' }
    if (!ai.enabled()) return { error: 'off' }
    const input = text(story)
    const r = await ai.llm.complete({
      userID, purpose: 'translate_story', language: target, maxOutputTokens: Math.min(10_000, input.length + 800),
      messages: [{ role: 'system', content: `You translate a story told by a relative, keeping its warmth, tone and voice.\n${SAFETY}\nTranslate everything; keep names and places; add short idiom_notes only where a phrase has no direct equivalent.` }, { role: 'user', content: `Translate from ${languageName(project.language)} to ${languageName(target)}:\n\n${input}` }],
      output: { type: 'json_schema', name: 'translate_story', schema: SCHEMAS.translate_story },
    })
    if (!r.ok) return failed(r)
    const out = clip(r.output?.translated_text, 12_000)
    if (!out) return { error: 'invalid' }
    return { ok: true, text: out, language: target, notes: (Array.isArray(r.output?.idiom_notes) ? r.output.idiom_notes : []).slice(0, 8).map((c) => clean(c, 160)).filter(Boolean) }
  }

  /** The person's remaining AI requests today (for the story page), or null when unknown. */
  async function remaining(userID) {
    if (!ai.enabled()) return null
    const r = await ai.llm.usage(userID)
    return r.ok ? r.remaining.dayRequests : null
  }

  return { eligible, nextQuestion, tidy, translate, remaining }
}
