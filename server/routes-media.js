// The calls the uploader (public/uploader.js) and the players make, for one answer: reserve a file, say it arrived, remove it,
// get a short-lived link to open it. The same five calls serve the storyteller (under /s/<link>/media, the link is the
// credential) and the organizer (under /app/p/<id>/s/<id>/media, the session is); the caller checks who may touch the answer
// first and passes the project and the answer in. Nothing is public and no link is ever logged or kept.
const ERRORS = { type: 400, size: 400, seconds: 400, count: 409, quota: 409, retry: 409, gone: 404, off: 503, unavailable: 503, refused: 502 }

export function createMediaRoutes({ media, ctx }) {
  const { send, json, readJson } = ctx
  const NO_STORE = { 'Cache-Control': 'no-store' }
  const fail = (res, error) => json(res, ERRORS[error] || 500, { error })

  /**
   * `rest`: what follows `/media` in the address ('' for the collection, '<id>' or '<id>/<action>'). `write`: whether this
   * caller may add and remove files (the storyteller only while the answer is open). Returns once answered.
   */
  async function handle(req, res, { project, prompt, rest, write }) {
    const [id, action] = rest.split('/').filter(Boolean)
    const m = req.method
    if (!id && m === 'POST') {
      if (!write) return fail(res, 'gone')
      const body = await readJson(req)
      if (!body) return fail(res, 'type')
      const r = await media.reserve(project, prompt, body)
      if (!r.ok) return fail(res, r.error)
      return json(res, 200, { id: r.id, uploadURL: r.ticket.uploadURL, headers: r.ticket.headers })
    }
    if (id && action === 'complete' && m === 'POST') {
      if (!write) return fail(res, 'gone')
      const r = await media.complete(project, prompt, id)
      return r.ok ? json(res, 200, { id, kind: r.media.kind, type: r.media.content_type, seconds: r.media.seconds }) : fail(res, r.error)
    }
    if (id && action === 'remove' && m === 'POST') {
      if (!write) return fail(res, 'gone')
      const r = await media.remove(project, prompt, id)
      return r.ok ? json(res, 200, { ok: true }) : fail(res, r.error)
    }
    if (id && action === 'link' && m === 'POST') {
      const r = await media.link(project, id, prompt.id)
      return r.url ? json(res, 200, { url: r.url, type: r.media.content_type }) : fail(res, r.error)
    }
    if (id && !action && (m === 'GET' || m === 'HEAD')) {
      const r = await media.link(project, id, prompt.id)
      return r.url ? send(res, 302, '', { ...NO_STORE, Location: r.url }) : send(res, r.error === 'gone' ? 404 : 503, '', NO_STORE)
    }
    return send(res, 405, '', { ...NO_STORE, Allow: 'GET, HEAD, POST' })
  }

  return { handle }
}
