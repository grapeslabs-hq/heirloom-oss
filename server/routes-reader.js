// The routes of the people who read, none of which needs the storyteller's link: the family read link /f/<link> (and the files
// it shows), the audio page a printed QR code opens /a/<link> (and its file), and the invitation /invite/<link> of a family
// member. The links are signed (server/signed.js); an unknown, revoked or rotated one gets the same plain page. Every answer is
// uncached (a revoked link stops working at once), unindexed and sends no referrer to other sites. Nothing here changes anything
// except accepting an invitation.
import * as views from './views-reader.js'
import { readerData } from './reader.js'
import { find } from './tokens.js'

const F = /^\/f\/([A-Za-z0-9_-]{43})(?:\/media\/([A-Za-z0-9_-]{8,24}))?$/
const A = /^\/a\/([A-Za-z0-9_-]{43})(?:\/([A-Za-z0-9_-]{8,24}))?$/
const INVITE = /^\/invite\/([A-Za-z0-9_-]{43})$/
const HEADERS = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex' }

export function createReaderRoutes({ db, signer, family, book, media, files, ctx }) {
  const { html, send, redirect, limited, cookies, pageHeaders, signInHref } = ctx
  const page = (res, status, body) => html(res, status, body, HEADERS)
  const closed = (res) => page(res, 404, views.readerClosedPage())

  /** True when the request was one of these routes (and has been answered). `session`: the signed-in person, or null. */
  async function handle(req, res, url, session) {
    const p = url.pathname
    const f = F.exec(p)
    const a = !f && A.exec(p)
    const inv = !f && !a && INVITE.exec(p)
    if (!f && !a && !inv) return false
    const m = req.method
    if (m !== 'GET' && m !== 'HEAD') { send(res, 405, '', { ...HEADERS, Allow: 'GET, HEAD' }); return true }
    if (limited(`reader:${cookies.limitKey(req)}`, 120)) { send(res, 429, '', { ...HEADERS, 'Retry-After': '60' }); return true }

    if (inv) return invitation(res, inv[1], session)

    if (f) {
      const project = signer.openFamily(f[1])
      if (!project) return closed(res)
      if (f[2]) return fileOf(res, project, f[2])
      const by = url.searchParams.get('by')
      const data = readerData({ db, project, by, chapters: book.chapters })
      pageHeaders(res, { files: true })
      return page(res, 200, views.readerPage({ data, base: `/f/${f[1]}/media`, here: `/f/${f[1]}` }))
    }

    const memo = signer.openAudio(a[1])
    const project = memo && db.projectGet(memo.project_id)
    if (!project) return closed(res)
    if (a[2]) return a[2] === memo.id ? fileOf(res, project, memo.id) : closed(res)
    const story = db.storiesOf(project.id).find((s) => s.prompt_id === memo.prompt_id) || null
    pageHeaders(res, { files: true })
    return page(res, 200, views.listenPage({ project, story, prompt: db.promptGet(memo.prompt_id), media: memo, base: `/a/${a[1]}` }))
  }

  /** A file of the project, through a short-lived link. */
  async function fileOf(res, project, id) {
    const r = await media.link(project, id)
    if (r.url) { send(res, 302, '', { ...HEADERS, Location: r.url }); return true }
    send(res, r.error === 'gone' ? 404 : 503, '', HEADERS)
    return true
  }

  async function invitation(res, raw, session) {
    const row = find(db, raw, 'invite')
    const member = row && db.memberGet(row.prompt_id)
    const project = member && db.projectGet(member.project_id)
    if (!project) { page(res, 404, views.inviteClosedPage()); return true }
    if (!session) {
      const organizer = db.contactOf(project.owner_id)?.name || ctx.t('mail.someone')
      page(res, 200, views.invitePage({ project, organizer, signUp: signInHref(`/invite/${raw}`, '/signup'), signIn: signInHref(`/invite/${raw}`) }))
      return true
    }
    const r = family.accept(raw, { sub: session.sub })
    if (r.ok) redirect(res, `/app/shared/${project.id}`)
    else if (r.error === 'owner') redirect(res, `/app/p/${project.id}`)
    else page(res, 404, views.inviteClosedPage())
    return true
  }

  return { handle }
}
