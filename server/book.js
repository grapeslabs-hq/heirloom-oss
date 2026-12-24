// Book Studio and the exports. The browser makes the PDF (the book is a print-ready page,
// "Save as PDF" is the browser's own print), so the server only lays the pages out: zero extra CPU, nothing stored but the choices.
// The Studio: cover colour and photo, a dedication, the order of the chapters, the paper (A4, Letter, 6x9 inch, A5), the
// layout and audio QR codes next to every voice memo. The QR codes printed in an earlier book keep playing
// (server/signed.js), and the JSON and Markdown exports are always there.
import { clean, clip } from './projects.js'
import { qrSvg } from './qr.js'

export const SIZES = Object.freeze(['a4', 'letter', '6x9', 'a5'])
export const LAYOUTS = Object.freeze(['classic', 'modern', 'large'])
export const THEMES = Object.freeze(['linen', 'forest', 'rose', 'midnight', 'sand'])
export const MAX_TITLE = 80
export const MAX_DEDICATION = 600
const storyText = (s) => s.text_edited ?? s.text_original
const chapterKey = (s) => String(s.chapter || '').trim()

export function createBook({ db, signer, publicUrl, enabled: on = true }) {
  const enabled = () => on

  /** What the book is made of for this project: the saved choices, or the standard ones. */
  function settings(project) {
    const row = db.bookGet(project.id)
    return {
      title: row?.title || '', subtitle: row?.subtitle || '', photos: row ? Boolean(row.photos) : true,
      theme: row?.theme || 'linen', size: row?.size || 'a4', layout: row?.layout || 'classic',
      dedication: row?.dedication || '', cover_media: row?.cover_media || null, qr: row ? Boolean(row.qr) : false,
      order: (() => { try { const v = JSON.parse(row?.chapter_order || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [] } catch { return [] } })(),
    }
  }

  /** Reads the Book Studio form. */
  function save(project, form) {
    const old = settings(project)
    const pick = (value, list, dflt) => (list.includes(value) ? value : dflt)
    const cover = String(form.get('cover') || '')
    const next = {
      title: clean(form.get('title'), MAX_TITLE), subtitle: clean(form.get('subtitle'), MAX_TITLE), photos: form.get('photos') === '1',
      theme: pick(form.get('theme'), THEMES, old.theme), size: pick(form.get('size'), SIZES, old.size), layout: pick(form.get('layout'), LAYOUTS, old.layout),
      dedication: clip(form.get('dedication'), MAX_DEDICATION), qr: form.get('qr') === '1',
      cover_media: cover && db.mediaGet(cover)?.project_id === project.id && db.mediaGet(cover).kind === 'photo' ? cover : null,
      order: old.order,
    }
    db.bookSave(project.id, { ...next, chapter_order: JSON.stringify(next.order) })
    return { ok: true }
  }

  /** The chapters in the order of the book: the saved order first, then the rest by the date of their first story. */
  function chapters(project, order = settings(project).order) {
    const groups = new Map()
    for (const s of db.storiesOf(project.id)) {
      const key = chapterKey(s)
      if (!groups.has(key)) groups.set(key, { name: key, stories: [] })
      groups.get(key).stories.push(s)
    }
    const named = [...groups.values()].filter((g) => g.name)
    const rest = groups.get('')
    const ordered = [...order.map((n) => groups.get(n)).filter(Boolean), ...named.filter((g) => !order.includes(g.name))]
    return { groups: [...ordered, ...(rest ? [rest] : [])], named: ordered.map((g) => g.name) }
  }

  /** Moves a chapter one place earlier or later. */
  function moveChapter(project, name, dir) {
    const { named } = chapters(project)
    const i = named.indexOf(name)
    const j = i + (dir === 'up' ? -1 : 1)
    if (i < 0 || j < 0 || j >= named.length) return { error: 'gone' }
    ;[named[i], named[j]] = [named[j], named[i]]
    const s = settings(project)
    db.bookSave(project.id, { title: s.title, subtitle: s.subtitle, theme: s.theme, cover_media: s.cover_media, dedication: s.dedication, chapter_order: JSON.stringify(named), size: s.size, layout: s.layout, photos: s.photos, qr: s.qr })
    return { ok: true }
  }

  /**
   * The book as the print page lays it out: the cover, the dedication, the chapters with their stories (text, place and decade, photos,
   * and where a voice memo has an audio QR code, its picture). `mediaPath(story, media)`: the address of a photo for the organizer.
   */
  function model(project, { mediaPath }) {
    const s = settings(project)
    const { groups } = chapters(project, s.order)
    const hasChapters = groups.some((g) => g.name)
    const cover = s.cover_media ? db.mediaGet(s.cover_media) : null
    const coverStory = cover && cover.status === 'ready' ? db.storiesOf(project.id).find((x) => x.prompt_id === cover.prompt_id) : null
    const prompts = new Map(db.storiesOf(project.id).map((st) => [st.id, st.prompt_id ? db.promptGet(st.prompt_id) : null]))
    const view = (st) => {
      const items = st.prompt_id ? db.mediaOfPrompt(st.prompt_id) : []
      const audio = items.find((m) => m.kind === 'audio') || null
      return {
        id: st.id, date: st.created_at, question: prompts.get(st.id)?.question || '', text: storyText(st), place: st.place || '', decade: st.decade || '',
        photos: s.photos ? items.filter((m) => m.kind === 'photo').map((m) => ({ id: m.id, src: mediaPath(st, m) })) : [],
        audio: audio && { id: audio.id, seconds: audio.seconds, qr: s.qr ? qrSvg(`${publicUrl}/a/${signer.audio(audio, project)}`, '') : null },
      }
    }
    return {
      settings: s, hasChapters,
      cover: coverStory ? { src: mediaPath(coverStory, cover) } : null,
      groups: groups.map((g) => ({ name: g.name, stories: g.stories.map(view) })),
      storyCount: groups.reduce((n, g) => n + g.stories.length, 0),
      qrCount: groups.reduce((n, g) => n + g.stories.filter((st) => s.qr && (st.prompt_id ? db.mediaOfPrompt(st.prompt_id).some((m) => m.kind === 'audio') : false)).length, 0),
    }
  }

  /** The photos of the project the cover can be (organizer choice). */
  const coverChoices = (project) => db.mediaOfProject(project.id).filter((m) => m.kind === 'photo' && m.status === 'ready')

  /**
   * Everything of the project as data (the JSON export): the stories with their original and edited words, translations, the
   * files (named as the export page lists them), and the family's notes. Nothing is left out and nothing is limited.
   */
  function archive(project, { now = Date.now() } = {}) {
    const notes = db.notesOfProject(project.id)
    return {
      format: 'heirloom-export', version: 1, exportedAt: new Date(now).toISOString(),
      project: { storyteller: project.storyteller_name, relationship: project.relationship || null, language: project.language, status: project.status, createdAt: new Date(project.created_at).toISOString() },
      stories: db.storiesOf(project.id).map((st) => {
        const prompt = st.prompt_id ? db.promptGet(st.prompt_id) : null
        const files = st.prompt_id ? fileNames(st) : []
        return {
          id: st.id, date: new Date(st.created_at).toISOString(), question: prompt?.question || null,
          text: storyText(st), original: st.text_original, edited: st.text_edited && st.text_edited !== st.text_original ? st.text_edited : null,
          translation: st.translation ? { language: st.translation_lang, text: st.translation } : null,
          chapter: st.chapter || null, decade: st.decade || null, place: st.place || null,
          files: files.map((f) => ({ file: f.name, kind: f.media.kind, contentType: f.media.content_type, bytes: f.media.size, seconds: f.media.seconds })),
          notes: notes.filter((n) => n.story_id === st.id).map((n) => ({ from: n.member_name, kind: n.kind, text: n.text || null, date: new Date(n.created_at).toISOString() })),
        }
      }),
    }
  }

  /** The files of an answer with the names the export gives them: <date>-<story number>-<kind>-<n>.<extension>. */
  function fileNames(story) {
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3' }
    const day = new Date(story.created_at).toISOString().slice(0, 10)
    const counters = {}
    return db.mediaOfPrompt(story.prompt_id).map((m) => {
      counters[m.kind] = (counters[m.kind] || 0) + 1
      return { media: m, name: `${day}-${story.id.slice(0, 6)}-${m.kind === 'audio' ? 'voice' : 'photo'}-${counters[m.kind]}.${ext[m.content_type] || 'bin'}` }
    })
  }

  /** The same, as Markdown: easy to read anywhere and to paste into another tool. `labels`: the translated words. */
  function markdown(project, labels) {
    const data = archive(project)
    const out = [`# ${project.storyteller_name}`, '']
    if (project.relationship) out.push(`_${project.relationship}_`, '')
    for (const st of data.stories) {
      out.push(`## ${st.question || labels.story}`, '', `${st.date.slice(0, 10)}${st.place ? ` · ${st.place}` : ''}${st.decade ? ` · ${st.decade}` : ''}${st.chapter ? ` · ${st.chapter}` : ''}`, '')
      if (st.text) out.push(st.text, '')
      if (st.translation) out.push(`### ${labels.translation} (${st.translation.language})`, '', st.translation.text, '')
      for (const f of st.files) out.push(`- ${f.kind === 'audio' ? labels.voice : labels.photo}: ${f.file}`)
      if (st.files.length) out.push('')
      for (const n of st.notes) out.push(`> ${n.from}${n.kind === 'love' ? ` ${labels.love}` : `: ${n.text}`}`)
      if (st.notes.length) out.push('')
    }
    return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`
  }

  /** What the Preservation Kit says: counts and dates, no story text. */
  function facts(project) {
    const stories = db.storiesOf(project.id)
    const media = db.mediaOfProject(project.id).filter((m) => m.status === 'ready')
    return {
      stories: stories.length, voice: media.filter((m) => m.kind === 'audio').length, photos: media.filter((m) => m.kind === 'photo').length,
      first: stories[0]?.created_at || null, last: stories.at(-1)?.created_at || null, members: db.memberCount(project.id),
    }
  }

  return { enabled, settings, save, chapters, moveChapter, model, coverChoices, archive, fileNames, markdown, facts }
}
