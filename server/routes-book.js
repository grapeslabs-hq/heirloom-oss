// The organizer's Book Studio (/app/p/<id>/book, the print-ready book, the chapter order), the exports (JSON, Markdown, every
// file), In Memoriam and the Preservation sheet. The PDF itself is made by the browser from the print page (server/views-book.js).
// Exports, In Memoriam and the Preservation sheet are never switched off; Book Studio is BOOK_ENABLED.
import * as views from './views-book.js'
import { dateText } from './emails.js'
import { currentLanguage } from './i18n.js'

const ID = '[A-Za-z0-9_-]{8,24}'
const BOOK = new RegExp(`^/app/p/(${ID})/book(?:/(print|chapter|qr-renew))?$`)
const OTHER = new RegExp(`^/app/p/(${ID})/(export|export\\.json|export\\.md|memoriam|preservation|media/(${ID}))$`)

const slug = (name) => String(name || '').normalize('NFKD').replace(/[^\x20-\x7e]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'stories'

export function createBookRoutes({ db, book, projects, media, ctx, publicUrl, family, now = Date.now }) {
  const { send, redirect, readForm, formCsrfOk, pageHeaders, html, t } = ctx
  const matches = (p) => BOOK.test(p) || OTHER.test(p)
  const NO_STORE = { 'Cache-Control': 'no-store' }

  async function handle(req, res, url, session, { user, notFound }) {
    const m = req.method
    const get = m === 'GET' || m === 'HEAD'
    const b = BOOK.exec(url.pathname)
    const o = !b && OTHER.exec(url.pathname)
    if (!b && !o) return false
    const project = db.projectGet((b || o)[1])
    if (!project || project.owner_id !== session.sub) return notFound()
    const flash = /^[a-z_]+$/.test(url.searchParams.get('done') || '') && ctx.flashes.has(url.searchParams.get('done')) ? url.searchParams.get('done') : null

    if (b) {
      if (!book.enabled()) return notFound()
      const what = b[2]
      if (get && !what) {
        const s = book.settings(project)
        const page = views.bookStudioPage({ user, project, s, chapters: book.chapters(project).named, covers: book.coverChoices(project), flash, storyCount: db.storyCount(project.id), nav: { family: family.enabled(), book: book.enabled() } })
        html(res, 200, page)
        return true
      }
      if (get && what === 'print') {
        const model = book.model(project, { mediaPath: (st, md) => `/app/p/${project.id}/media/${md.id}` })
        pageHeaders(res, { files: true })
        html(res, 200, views.bookPrintPage({ project, model, title: model.settings.title }), NO_STORE)
        return true
      }
      if (m !== 'POST') return notFound()
      const form = await readForm(req)
      if (!form || !formCsrfOk(req, session, form)) { ctx.message(res, session, t('common.error_title'), t('common.page_expired'), 403); return true }
      const back = (done) => { redirect(res, `/app/p/${project.id}/book${done ? `?done=${done}` : ''}`); return true }
      if (what === 'chapter') { book.moveChapter(project, form.get('name'), form.get('dir') === 'up' ? 'up' : 'down'); return back('chapter_moved') }
      if (what === 'qr-renew') {
        if (form.get('confirm') !== 'yes') return back()
        db.projectUpdate(project.id, { qr_epoch: project.qr_epoch + 1 })
        return back('qr_renewed')
      }
      book.save(project, form)
      return back('book_saved')
    }

    // exports, In Memoriam, the Preservation sheet, a file of the project
    const what = o[2]
    if (o[3]) {
      if (!get) return notFound()
      const r = await media.link(project, o[3])
      send(res, r.url ? 302 : r.error === 'gone' ? 404 : 503, '', { ...NO_STORE, ...(r.url ? { Location: r.url } : {}) })
      return true
    }
    if (what === 'export' && get) {
      const files = db.storiesOf(project.id).filter((st) => st.prompt_id).flatMap((st) => book.fileNames(st))
      const page = views.exportPage({ user, project, files, flash, nav: { family: family.enabled(), book: book.enabled() } })
      html(res, 200, page)
      return true
    }
    if ((what === 'export.json' || what === 'export.md') && get) {
      const name = `heirloom-${slug(project.storyteller_name)}`
      if (what === 'export.json') { send(res, 200, `${JSON.stringify(book.archive(project, { now: now() }), null, 2)}\n`, { ...NO_STORE, 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.json"` }); return true }
      const labels = { story: t('export.story'), translation: t('story.translation', { language: '' }).trim(), voice: t('export.voice'), photo: t('export.photo'), love: t('export.love') }
      send(res, 200, book.markdown(project, labels), { ...NO_STORE, 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.md"` })
      return true
    }
    if (what === 'preservation' && get) {
      const link = family.link(project)
      html(res, 200, views.preservationPage({ project, facts: book.facts(project), organizer: session.name || '', origin: publicUrl, familyUrl: link.on ? publicUrl + link.path : null, today: dateText(now(), currentLanguage(), 'UTC', { day: 'numeric', month: 'long', year: 'numeric' }) }), NO_STORE)
      return true
    }
    if (what === 'memoriam') {
      if (project.status === 'preserved') { redirect(res, `/app/p/${project.id}`); return true }
      if (get) { html(res, 200, views.memoriamPage({ user, project })); return true }
      const form = await readForm(req)
      if (!form || !formCsrfOk(req, session, form)) { ctx.message(res, session, t('common.error_title'), t('common.page_expired'), 403); return true }
      if (form.get('confirm') === 'yes') { projects.memoriam(project); redirect(res, `/app/p/${project.id}?done=memoriam`) } else redirect(res, `/app/p/${project.id}`)
      return true
    }
    return notFound()
  }

  return { handle, matches }
}
