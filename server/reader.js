// What the family read page shows (server/views-reader.js): the stories of a project in the order of its chapters or by decade,
// each with its files and, for an invited member, the family's Love and notes. Only what the storyteller sent and the organizer
// kept: the organizer's own tags (chapter, decade, place) and edits, never the translation drafts, never anything unsent.
import { t } from './i18n.js'

const story = (db, st, member) => {
  const prompt = st.prompt_id ? db.promptGet(st.prompt_id) : null
  const notes = db.notesOfStory(st.id)
  return {
    id: st.id, question: prompt?.question || '', text: st.text_edited ?? st.text_original, date: st.created_at, place: st.place || '', decade: st.decade || '',
    files: st.prompt_id ? db.mediaOfPrompt(st.prompt_id) : [],
    notes: notes.filter((n) => n.kind === 'note').map((n) => ({ id: n.id, from: n.member_name, text: n.text })),
    loves: notes.filter((n) => n.kind === 'love').length,
    loved: Boolean(member) && notes.some((n) => n.kind === 'love' && n.member_id === member.id),
  }
}

/** `by`: 'chapter' (the order of the book) or 'decade'. `chapters(project)`: Book Studio's grouping (server/book.js). */
export function readerData({ db, project, by = 'chapter', chapters, member = null }) {
  const mode = by === 'decade' ? 'decade' : 'chapter'
  const all = db.storiesOf(project.id)
  const sections = []
  if (mode === 'chapter') {
    const { groups } = chapters(project)
    const named = groups.some((g) => g.name)
    groups.forEach((g, i) => sections.push({ id: `c${i + 1}`, title: g.name || (named ? t('reader.more') : t('reader.all')), stories: g.stories.map((x) => story(db, x, member)) }))
  } else {
    const byDecade = new Map()
    for (const x of all) { const k = String(x.decade || '').trim(); if (!byDecade.has(k)) byDecade.set(k, []); byDecade.get(k).push(x) }
    const keys = [...byDecade.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    if (byDecade.has('')) keys.push('')
    keys.forEach((k, i) => sections.push({ id: `d${i + 1}`, title: k || t('reader.no_decade'), stories: byDecade.get(k).map((x) => story(db, x, member)) }))
  }
  return { project, by: mode, sections, count: all.length }
}
