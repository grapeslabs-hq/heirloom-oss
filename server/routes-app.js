// The organizer's routes (signed in): the project list, a new project, one project and its stories.
// Every page belongs to its owner: a project that is someone else's is a 404, the same as one that does not exist. Every
// change is a form POST with the session's CSRF token, and ends in a redirect.
import * as views from './views-app.js'
import { clip, clean, MAX_STORY } from './projects.js'
import { createMediaRoutes } from './routes-media.js'
import { mediaSection } from './views-media.js'
import { createCircleRoutes } from './routes-circle.js'
import { createBookRoutes } from './routes-book.js'
import { matchLanguage } from './i18n.js'
import { LANGS } from './questions.js'

const ID = '[A-Za-z0-9_-]{8,24}'
const R = {
  list: /^\/app$/,
  new: /^\/app\/new$/,
  create: /^\/app\/projects$/,
  project: new RegExp(`^/app/p/(${ID})$`),
  action: new RegExp(`^/app/p/(${ID})/(welcome|pause|resume|swap|question|settings|regenerate|delete)$`),
  story: new RegExp(`^/app/p/(${ID})/s/(${ID})$`),
  storyAction: new RegExp(`^/app/p/(${ID})/s/(${ID})/(restore|delete|tidy|translate)$`),
  media: new RegExp(`^/app/p/(${ID})/s/(${ID})/media((?:/${ID}(?:/(?:complete|remove|link))?)?)$`),
}

export function createAppRoutes({ db, projects, adaptive, media, files, ai, family, book, publicUrl, maxProjects, ctx, log, now = Date.now }) {
  const { html, send, redirect, readForm, apiCsrfOk, formCsrfOk, limited, pageViewer, errorAnswer, message, signInHref, pageHeaders, mail } = ctx
  const mediaRoutes = createMediaRoutes({ media, ctx })
  const circle = createCircleRoutes({ db, family, book, media, ctx, publicUrl })
  const bookRoutes = createBookRoutes({ db, book, projects, media, ctx, publicUrl, family, now })

  const owner = (session) => ({ sub: session.sub, name: session.name, language: session.language })
  const mine = (id, session) => { const p = db.projectGet(id); return p && p.owner_id === session.sub ? p : null }
  const flashOf = (url) => (views.FLASH.has(url.searchParams.get('done')) ? url.searchParams.get('done') : null)
  const to = (res, path, done) => redirect(res, done ? `${path}?done=${done}` : path)
  const room = (sub) => {
    const reader = db.user(sub)?.organizer === 0
    return { max: maxProjects, reader, room: !reader && db.projectCountOf(sub) < maxProjects }
  }

  /** Handles /app and below; false for any other path. `session`: the signed-in person, or null. */
  async function handle(req, res, url, session) {
    const p = url.pathname
    const m = req.method
    const get = m === 'GET' || m === 'HEAD'
    const route = Object.entries(R).map(([name, re]) => [name, re.exec(p)]).find(([, hit]) => hit)
    // Family Circle, Book Studio, the exports, In Memoriam and the family's own pages have their own files.
    const delegated = !route && (circle.matches(p) || bookRoutes.matches(p))
    if (!route && !delegated) return false
    if (route && !get && (m !== 'POST' || !['create', 'action', 'story', 'storyAction', 'media'].includes(route[0]))) return false
    if (delegated && m !== 'GET' && m !== 'HEAD' && m !== 'POST') return false
    if (!session) { if (get) redirect(res, signInHref(p)); else send(res, 401, '', { 'Cache-Control': 'no-store' }); return true }
    if (!get && limited(`app:${session.sub}`, 120)) { message(res, session, ctx.t('common.error_title'), ctx.t('common.too_many'), 429); return true }
    const user = pageViewer(req, session)
    const notFoundPage = () => { errorAnswer(req, res, session, 404); return true }
    if (delegated) {
      const extra = { user, notFound: notFoundPage }
      return (await circle.handle(req, res, url, session, extra)) || (await bookRoutes.handle(req, res, url, session, extra)) || notFoundPage()
    }
    const [name, hit] = route

    if (get && name !== 'media') {
      if (name === 'list') {
        const own = db.projectsOf(session.sub)
        const shared = db.projectsSharedWith(session.sub)
        return render(res, views.appPage({ user, projects: own, shared, flash: flashOf(url), room: room(session.sub), mail: mail() }))
      }
      if (name === 'new') {
        return render(res, views.newProjectPage({ user, zone: session.tz || 'UTC', ai: ai.enabled(), mail: mail(), room: room(session.sub), forWhom: url.searchParams.get('for') || '' }))
      }
      const project = hit[1] && mine(hit[1], session)
      if (!project) return notFoundPage()
      if (name === 'project') return projectPage(req, res, url, session, user, project)
      if (name === 'story') {
        const story = db.storyGet(hit[2])
        if (!story || story.project_id !== project.id) return notFoundPage()
        return storyPage(req, res, url, session, user, project, story)
      }
      return notFoundPage()
    }

    if (name === 'media') {
      const project = mine(hit[1], session)
      const story = project && db.storyGet(hit[2])
      const prompt = story && story.project_id === project.id && story.prompt_id ? db.promptGet(story.prompt_id) : null
      if (!prompt) return notFoundPage()
      if (!get && !apiCsrfOk(req, session)) { send(res, 403, '', { 'Cache-Control': 'no-store' }); return true }
      await mediaRoutes.handle(req, res, { project, prompt, rest: hit[3], write: true })
      return true
    }

    // ---- changes
    const form = await readForm(req)
    if (!form || !formCsrfOk(req, session, form)) { message(res, session, ctx.t('common.error_title'), ctx.t('common.page_expired'), 403); return true }

    if (name === 'create') {
      const r = projects.readForm(form)
      if (r.errors) { await render(res, views.newProjectPage({ user, values: formValues(form), errors: r.errors, zone: session.tz || 'UTC', ai: ai.enabled(), mail: mail() }), {}, 400); return true }
      const made = await projects.create(owner(session), r.value)
      if (made.error) { await render(res, views.newProjectPage({ user, values: formValues(form), errors: [made.error], zone: session.tz || 'UTC', ai: ai.enabled(), mail: mail(), room: { room: false, reader: made.error === 'reader' } }), {}, made.error === 'reader' ? 403 : 409); return true }
      return to(res, `/app/p/${made.id}`, made.mail === 'sent' ? 'welcome_sent' : made.mail === 'skipped' ? 'welcome_skipped' : made.mail === undefined ? 'welcome_wait' : 'welcome_failed') || true
    }

    const project = hit[1] && mine(hit[1], session)
    if (!project) return notFoundPage()
    const base = `/app/p/${project.id}`

    if (name === 'action') {
      const what = hit[2]
      if (what === 'welcome') {
        const r = await projects.sendWelcome(project.id, session.name)
        return to(res, base, r.error === 'wait' ? 'welcome_wait' : r.status === 'sent' ? 'welcome_sent' : r.status === 'skipped' ? 'welcome_skipped' : 'welcome_failed') || true
      }
      if (what === 'pause') { projects.pause(project, 'organizer'); return to(res, base, 'paused') || true }
      if (what === 'resume') { projects.resume(project, 'organizer'); return to(res, base, 'resumed') || true }
      if (what === 'regenerate') {
        const r = await projects.regenerate(project)
        return to(res, base, r.ok ? 'regenerated' : r.error === 'off' || r.error === 'no_answers' ? 'ai_off' : 'regenerate_failed') || true
      }
      if (what === 'swap') {
        const prompt = projects.nextPrompt(project)
        const r = prompt && !prompt.sent_at ? projects.swapQuestion(project, prompt) : { error: 'gone' }
        return to(res, base, r.ok ? 'question_swapped' : 'question_bad') || true
      }
      if (what === 'question') { const r = projects.setCustomQuestion(project, form.get('question')); return to(res, base, r.ok ? 'question_saved' : 'question_bad') || true }
      if (what === 'settings') {
        const r = projects.updateSettings(project, form)
        return to(res, base, r.ok ? 'saved' : 'question_bad') || true
      }
      if (what === 'delete') {
        if (form.get('confirm') !== 'yes') return to(res, base) || true
        db.projectDelete(project.id, session.sub)
        await media.flush() // their files go too (a failure is retried by the scheduler)
        log.info('a project was deleted', { event: 'project.deleted' })
        return to(res, '/app') || true
      }
    }

    if (name === 'story' || name === 'storyAction') {
      const story = db.storyGet(hit[2])
      if (!story || story.project_id !== project.id) return notFoundPage()
      const back = `${base}/s/${story.id}`
      if (name === 'storyAction' && (hit[3] === 'tidy' || hit[3] === 'translate')) {
        const r = hit[3] === 'tidy' ? await adaptive.tidy(project, story, session.sub) : await adaptive.translate(project, story, form.get('to'), session.sub)
        if (!r.ok) return to(res, back, `ai_${r.error}`) || true
        if (hit[3] === 'tidy') db.storyUpdate(story.id, { text_edited: r.text === story.text_original ? null : r.text })
        else db.storyUpdate(story.id, { translation: r.text, translation_lang: r.language })
        return to(res, back, hit[3] === 'tidy' ? 'story_tidied' : 'story_translated') || true
      }
      if (name === 'storyAction' && hit[3] === 'restore') { db.storyUpdate(story.id, { text_edited: null }); return to(res, back, 'story_restored') || true }
      if (name === 'storyAction' && hit[3] === 'delete') {
        if (form.get('confirm') === 'yes') { db.storyDelete(story.id, project.id); await media.flush(); return to(res, base) || true }
        return to(res, back) || true
      }
      const text = clip(form.get('text'), MAX_STORY)
      if (!text && !(story.prompt_id && db.mediaOfPrompt(story.prompt_id).length)) return to(res, back) || true
      db.storyUpdate(story.id, { text_edited: !text || text === story.text_original ? null : text, chapter: clean(form.get('chapter'), 60) || null, decade: clean(form.get('decade'), 20) || null, place: clean(form.get('place'), 80) || null })
      return to(res, back, 'story_saved') || true
    }
    return notFoundPage()
  }

  async function render(res, page, extra = {}, status = 200) {
    pageHeaders(res, extra)
    html(res, status, page)
    return true
  }

  async function projectPage(req, res, url, session, user, project) {
    const up = await projects.upcoming(project)
    const stories = db.storyCards(project.id)
    const aiOn = ai.enabled()
    const canAdapt = aiOn && project.status === 'active' && Boolean(project.adaptive)
    const left = canAdapt ? await adaptive.remaining(session.sub) : null
    return render(res, views.projectPage({ user, project, up, stories, flash: flashOf(url), ai: aiOn, canAdapt, left, mail: mail(), storageFull: files.enabled() && Boolean(project.storage_full_at) && project.status !== 'preserved', nav: { family: family.enabled(), book: book.enabled() }, suggestions: db.suggestionsOf(project.id, 'pending') }))
  }

  async function storyPage(req, res, url, session, user, project, story) {
    const prompt = story.prompt_id ? db.promptGet(story.prompt_id) : null
    const items = prompt ? db.mediaOfPrompt(prompt.id) : []
    const canAdd = Boolean(prompt) && files.enabled()
    const mediaHtml = prompt ? mediaSection({
      base: `/app/p/${project.id}/s/${story.id}/media`, items, audience: 'organizer', lang: project.language,
      add: canAdd ? { audio: false, photos: true, minutes: files.audioMaxMinutes() } : false,
    }) : ''
    return render(res, views.storyPage({
      user, project, story, prompt, flash: flashOf(url), mediaHtml, notes: db.notesOfStory(story.id), count: db.storyCount(project.id),
      tools: ai.enabled() ? { left: await adaptive.remaining(session.sub), language: matchLanguage(session.language || '') || 'en' } : null,
    }), { files: canAdd || items.length > 0 })
  }

  /** What the person typed, to show it again after an error. */
  function formValues(form) {
    return { name: form.get('name') || '', relationship: form.get('relationship') || '', email: form.get('email') || '', language: form.get('language'), timezone: form.get('timezone') || '', cadence: form.get('cadence'), day: Number(form.get('cadence') === 'monthly' ? form.get('monthday') : form.get('day')) || 0, hour: form.get('hour'), theme: form.get('theme'), avoid: String(form.get('avoid') || '').split('\n').map((s) => s.trim()).filter(Boolean), note: form.get('note') || '', adaptive: form.has('adaptive_set') ? (form.get('adaptive') === '1' ? 1 : 0) : undefined }
  }

  return { handle }
}
