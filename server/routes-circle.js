// The Family Circle routes of the organizer (/app/p/<id>/family and its forms) and of an invited family member who is signed in
// (/app/shared/<id>: the same stories, read only, with a Love, a short note and a suggested question). Every page belongs to
// its owner or its member: anything else is a 404, the same as a project that does not exist. Every change is a form POST with
// the session's CSRF token and ends in a redirect.
import * as views from './views-family.js'
import { readerPage } from './views-reader.js'
import { readerData } from './reader.js'

const ID = '[A-Za-z0-9_-]{8,24}'
const FAMILY = new RegExp(`^/app/p/(${ID})/family(?:/(link|invite|remove|suggestions|suggestion|note))?$`)
const SHARED = new RegExp(`^/app/shared/(${ID})(?:/(love|note|suggest)|/media/(${ID}))?$`)
const NOTICES = { noted: { key: 'reader.notice.noted' }, suggested: { key: 'reader.notice.suggested' }, failed: { key: 'reader.notice.failed', error: true }, paused: { key: 'reader.paused', error: true } }

export function createCircleRoutes({ db, family, book, media, ctx, publicUrl }) {
  const { send, redirect, readForm, formCsrfOk, pageHeaders, html } = ctx

  const matches = (p) => FAMILY.test(p) || SHARED.test(p)

  /** True when the request was one of these routes (answered). `session` is the signed-in person; `extra`: { user, notFound }. */
  async function handle(req, res, url, session, { user, notFound }) {
    const m = req.method
    const get = m === 'GET' || m === 'HEAD'
    const fam = FAMILY.exec(url.pathname)
    if (fam) {
      const project = db.projectGet(fam[1])
      if (!project || project.owner_id !== session.sub || !family.enabled()) return notFound()
      if (get && !fam[2]) return organizerPage(req, res, url, session, user, project)
      if (get || m !== 'POST' || !fam[2]) return notFound()
      return organizerAction(req, res, session, project, fam[2])
    }
    const sh = SHARED.exec(url.pathname)
    if (!sh) return false
    const project = db.projectGet(sh[1])
    if (!project) return notFound()
    if (project.owner_id === session.sub) { redirect(res, `/app/p/${project.id}`); return true }
    const member = db.memberOfUser(project.id, session.sub)
    if (!member) return notFound()
    if (sh[3]) {
      if (!get) return notFound()
      const r = await media.link(project, sh[3])
      send(res, r.url ? 302 : r.error === 'gone' ? 404 : 503, '', { 'Cache-Control': 'no-store', ...(r.url ? { Location: r.url } : {}) })
      return true
    }
    if (get && !sh[2]) return memberPage(req, res, url, session, user, project, member)
    if (get || m !== 'POST' || !sh[2]) return notFound()
    return memberAction(req, res, session, project, member, sh[2])
  }

  async function organizerPage(req, res, url, session, user, project) {
    const flash = /^[a-z_]+$/.test(url.searchParams.get('done') || '') ? url.searchParams.get('done') : null
    const page = views.familyPage({
      user, project, state: family.link(project), origin: publicUrl, members: db.membersOf(project.id), suggestions: db.suggestionsOf(project.id, 'pending'),
      pendingNotes: db.notesOfProject(project.id).filter((n) => n.kind === 'note').slice(-20).reverse(), flash: flash && ctx.flashes.has(flash) ? flash : null, mail: ctx.mail(), nav: { family: family.enabled(), book: book.enabled() },
    })
    html(res, 200, page)
    return true
  }

  async function organizerAction(req, res, session, project, action) {
    const form = await readForm(req)
    if (!form || !formCsrfOk(req, session, form)) { ctx.message(res, session, ctx.t('common.error_title'), ctx.t('common.page_expired'), 403); return true }
    const back = (done) => { redirect(res, `/app/p/${project.id}/family${done ? `?done=${done}` : ''}`); return true }
    if (action === 'link') {
      const mode = ['on', 'rotate', 'off'].includes(form.get('mode')) ? form.get('mode') : 'on'
      const r = family.setLink(project, mode)
      return back(r.error ? 'family_off' : mode === 'rotate' ? 'family_link_rotated' : mode === 'off' ? 'family_link_off' : 'family_link_on')
    }
    if (action === 'invite') {
      const r = await family.invite(project, { name: session.name, email: session.email, language: session.language }, { name: form.get('name'), email: form.get('email') })
      if (r.error) return back(r.error === 'off' ? 'family_off' : `family_invite_${r.error}`)
      return back(r.mail === 'sent' ? 'family_invited' : 'family_invite_failed')
    }
    if (action === 'remove') { family.removeMember(project, form.get('member')); return back('family_member_removed') }
    if (action === 'suggestions') { const r = await family.setSuggestions(project, form.get('on') === '1'); return back(r.error ? 'family_off' : 'suggestions_saved') }
    if (action === 'suggestion') {
      const r = family.decide(project, form.get('id'), form.get('decision') === 'approve' ? 'approve' : 'decline')
      return back(r.error ? 'suggestion_cannot' : form.get('decision') === 'approve' ? 'suggestion_used' : 'suggestion_declined')
    }
    if (action === 'note') { db.noteDelete(form.get('id'), project.id); return back('note_removed') }
    return false
  }

  async function memberPage(req, res, url, session, user, project, member) {
    const base = `/app/shared/${project.id}`
    const paused = !family.enabled()
    const data = readerData({ db, project, by: url.searchParams.get('by'), chapters: book.chapters, member })
    const notice = NOTICES[url.searchParams.get('done')] || null
    pageHeaders(res, { files: true })
    html(res, 200, readerPage({
      data, base: `${base}/media`, here: base, user, notice,
      member: { csrf: session.csrf, post: base, paused, suggest: Boolean(project.suggestions_on) && !['stopped', 'preserved'].includes(project.status) && family.enabled() },
    }))
    return true
  }

  async function memberAction(req, res, session, project, member, action) {
    const form = await readForm(req)
    if (!form || !formCsrfOk(req, session, form)) { ctx.message(res, session, ctx.t('common.error_title'), ctx.t('common.page_expired'), 403); return true }
    const base = `/app/shared/${project.id}`
    const story = db.storyGet(form.get('story') || '')
    let r
    if (action === 'love') r = await family.react(project, member, story, { kind: 'love' })
    else if (action === 'note') r = await family.react(project, member, story, { kind: 'note', text: form.get('text') })
    else r = await family.suggest(project, member, form.get('text'))
    const done = r.ok ? (action === 'suggest' ? 'suggested' : action === 'note' ? 'noted' : '') : r.error === 'paused' || r.error === 'off' ? 'paused' : 'failed'
    redirect(res, `${base}${done ? `?done=${done}` : ''}${story && action !== 'suggest' ? `#s-${story.id}` : ''}`)
    return true
  }

  return { handle, matches }
}
