// The storyteller's routes, no account: /s/<link> (the welcome handshake, the question), /s/<link>/draft, and /stop/<link>
// (pause or stop the emails; the organizer's stop of notifications). The link in the address is the whole credential:
// 43 random characters, only its SHA-256 stored (server/tokens.js). An unknown, expired or revoked link gets the same
// page. Every answer is uncached, unindexed and sends no referrer to other sites; every change is a POST from this
// origin.
import { withLanguage, currentLanguage } from './i18n.js'
import * as views from './views-guest.js'
import { t } from './i18n.js'
import { esc } from './html.js'
import { find, issue, GRACE_MS } from './tokens.js'
import { clip, MAX_STORY } from './projects.js'
import { dateText } from './emails.js'
import { mailName } from './mail.js'
import { createMediaRoutes } from './routes-media.js'
import { mediaSection } from './views-media.js'

const S = /^\/s\/([A-Za-z0-9_-]{43})(\/draft)?$/
const STOP = /^\/stop\/([A-Za-z0-9_-]{43})$/
const MEDIA = /^\/s\/([A-Za-z0-9_-]{43})\/media((?:\/[A-Za-z0-9_-]{8,24}(?:\/(?:complete|remove|link))?)?)$/
const NOTICES = new Set(['swapped', 'large', 'saved', 'empty'])
const HEADERS = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex' }

export function createGuestRoutes({ db, projects, emails, media, files, ai, ctx, now = Date.now, log }) {
  const { html, send, redirect, readForm, sameOrigin, limited, cookies, pageHeaders } = ctx
  const mediaRoutes = createMediaRoutes({ media, ctx })
  const page = (res, status, body) => html(res, status, body, HEADERS)

  /** True when the request was a storyteller's (and has been answered). */
  async function handle(req, res, url) {
    const mediaHit = MEDIA.exec(url.pathname)
    const s = !mediaHit && S.exec(url.pathname)
    const stop = !s && !mediaHit && STOP.exec(url.pathname)
    if (!s && !stop && !mediaHit) return false
    const m = req.method
    if (limited(`guest:${cookies.limitKey(req)}`, 90)) { send(res, 429, '', { ...HEADERS, 'Retry-After': '60' }); return true }
    if (m !== 'GET' && m !== 'HEAD' && m !== 'POST') { send(res, 405, '', { Allow: 'GET, HEAD, POST' }); return true }
    if (m === 'POST' && !sameOrigin(req)) { send(res, 403, '', HEADERS); return true }
    const raw = (s || stop || mediaHit)[1]
    if (limited(`guest-token:${raw.slice(0, 16)}`, 40)) { send(res, 429, '', { ...HEADERS, 'Retry-After': '60' }); return true }
    const row = stop ? find(db, raw, 'stop', 'digest') : mediaHit ? find(db, raw, 'prompt') : find(db, raw, 'welcome', 'prompt')
    const project = row && db.projectGet(row.project_id)
    if (!project) { page(res, 404, views.closedPage()); return true }
    await withLanguage(project.language, async () => {
      if (mediaHit) return mediaCall(req, res, mediaHit[2], row, project)
      if (stop) return stopRoute(req, res, raw, row, project)
      if (s[2]) return draft(req, res, row, project)
      return row.kind === 'welcome' ? welcome(req, res, raw, project) : prompt(req, res, url, raw, row, project)
    })
    return true
  }

  /** The uploader's and the players' calls for the answer of this link (server/routes-media.js). */
  async function mediaCall(req, res, rest, row, project) {
    const prompt = db.promptGet(row.prompt_id)
    if (!prompt || prompt.project_id !== project.id || ['stopped', 'preserved', 'awaiting'].includes(project.status)) return send(res, 404, '', HEADERS)
    const inGrace = prompt.answered_at && now() - prompt.answered_at <= GRACE_MS
    const write = !prompt.skipped_at && (!prompt.answered_at || Boolean(inGrace))
    return mediaRoutes.handle(req, res, { project, prompt, rest, write })
  }

  const organizerName = (project) => mailName(db.contactOf(project.owner_id)?.name, { fallback: t('mail.someone') })

  // ---- the welcome handshake (double opt-in)
  async function welcome(req, res, raw, project) {
    if (req.method !== 'POST') {
      if (project.status !== 'awaiting') return page(res, 200, views.alreadyPage(project))
      await pageHeaders(res, { mic: files.enabled() })
      return page(res, 200, views.welcomePage({ project, token: raw, organizer: organizerName(project), ai: ai.enabled() && Boolean(project.adaptive), voiceTest: files.enabled() }))
    }
    const form = await readForm(req)
    const action = form?.get('action')
    if (action === 'decline') {
      const r = projects.decline(project)
      return page(res, 200, r.ok ? views.declinedPage(project) : views.alreadyPage(project))
    }
    if (action !== 'confirm') return redirect(res, `/s/${raw}`)
    const r = projects.confirm(project, { large: form.get('large') === '1', nudge: form.get('nudge') === '1', day: form.get('day'), answerNow: form.get('when') === 'now' })
    if (!r.ok) return page(res, 200, views.alreadyPage(db.projectGet(project.id)))
    if (r.prompt) return redirect(res, `/s/${issue(db, { project: project.id, kind: 'prompt', prompt: r.prompt.id, now: now() })}`)
    return page(res, 200, views.confirmedPage(db.projectGet(project.id)))
  }

  // ---- the question
  async function prompt(req, res, url, raw, row, project) {
    if (['stopped', 'preserved'].includes(project.status) || project.status === 'awaiting') return page(res, 404, views.closedPage())
    const prompt = db.promptGet(row.prompt_id)
    if (!prompt || prompt.project_id !== project.id) return page(res, 404, views.closedPage())
    const story = db.storyOfPrompt(prompt.id)
    const inGrace = prompt.answered_at && now() - prompt.answered_at <= GRACE_MS
    if (req.method === 'POST') return act(req, res, raw, project, prompt, story, inGrace)
    if (prompt.skipped_at) return page(res, 200, views.messageGuest(project, 'guest.skipped.title', 'guest.skipped.text'))
    if (prompt.answered_at && !inGrace) return page(res, 200, views.messageGuest(project, 'guest.thanks.title', 'guest.thanks.done'))
    const notice = NOTICES.has(url.searchParams.get('n')) ? url.searchParams.get('n') : (prompt.remind_at && prompt.remind_at > now() ? 'remind' : null)
    const items = db.mediaOfPrompt(prompt.id)
    const open = !prompt.answered_at || inGrace
    const canAdd = open && files.enabled()
    await pageHeaders(res, { files: canAdd || items.length > 0, mic: true })
    const section = mediaSection({
      base: `/s/${raw}/media`, items, lang: project.language, dictate: open, canRemove: open,
      add: canAdd ? { audio: true, photos: true, minutes: files.audioMaxMinutes() } : false,
    })
    return page(res, 200, views.promptPage({
      project, prompt, token: raw, organizer: organizerName(project), story: inGrace ? story : null, draft: db.draftGet(prompt.id)?.text || '', notice, media: section, ai: prompt.source === 'ai',
      remindOn: prompt.remind_at ? dateText(prompt.remind_at, currentLanguage(), project.timezone) : null,
    }))
  }

  async function act(req, res, raw, project, prompt, story, inGrace) {
    const form = await readForm(req)
    // read again: while the form was arriving, another one may have answered this question
    prompt = db.promptGet(prompt.id)
    if (!prompt) return page(res, 404, views.closedPage())
    const action = form?.get('action')
    const back = (n) => redirect(res, `/s/${raw}${n ? `?n=${n}` : ''}`)
    const open = !prompt.answered_at && !prompt.skipped_at
    if (action === 'answer') {
      const text = clip(form.get('text'), MAX_STORY)
      if (prompt.skipped_at) return page(res, 404, views.closedPage())
      if (!text && !db.mediaOfPrompt(prompt.id).length) return back('empty') // a voice memo or photos alone are an answer
      if (prompt.answered_at) {
        if (!inGrace || !story) return page(res, 200, views.messageGuest(project, 'guest.thanks.title', 'guest.thanks.done'))
        db.storyUpdate(story.id, { text_original: text })
        return page(res, 200, views.thanksPage({ project: db.projectGet(project.id), token: raw, organizer: organizerName(project) }))
      }
      const made = projects.receiveStory(project, prompt, text)
      if (project.notify === 'instant') emails.organizer(project, db.contactOf(project.owner_id), { story: made, prompt }).catch(() => {})
      return page(res, 200, views.thanksPage({ project: db.projectGet(project.id), token: raw, organizer: organizerName(project) }))
    }
    if (action === 'swap' && open) { projects.swapQuestion(project, prompt); return back('swapped') }
    if (action === 'remind' && open) { db.promptUpdate(prompt.id, { remind_at: now() + 3 * 86400e3 }); return back() }
    if (action === 'skip' && open) { db.promptUpdate(prompt.id, { skipped_at: now(), remind_at: null }); return page(res, 200, views.messageGuest(project, 'guest.skipped.title', 'guest.skipped.text')) }
    if (action === 'large') { db.projectUpdate(project.id, { large_text: project.large_text ? 0 : 1 }); return back('large') }
    if (action === 'pause') {
      const r = projects.pause(project, 'storyteller')
      const resume = r.ok ? issue(db, { project: project.id, kind: 'stop', now: now() }) : null
      return page(res, 200, views.messageGuest(project, 'guest.paused.title', 'guest.paused.text', {}).replace('</main>', resume ? `<p><a class="ui-btn ui-btn-primary" href="/stop/${resume}">${esc(t('stop.resume'))}</a></p>\n</main>` : '</main>'))
    }
    if (action === 'stop') { projects.stop(project); return page(res, 200, views.messageGuest(project, 'stop.done.stop.title', 'stop.done.stop.text')) }
    return back()
  }

  async function draft(req, res, row, project) {
    if (req.method !== 'POST' || row.kind !== 'prompt' || project.status === 'stopped') return send(res, 404, '', HEADERS)
    const prompt = db.promptGet(row.prompt_id)
    if (!prompt || prompt.answered_at || prompt.skipped_at) return send(res, 409, '', HEADERS)
    const form = await readForm(req)
    const text = clip(form?.get('text'), MAX_STORY)
    if (text) db.draftSet(prompt.id, text)
    else db.draftDel(prompt.id)
    return send(res, 204, '', HEADERS)
  }

  // ---- the link at the end of every email
  async function stopRoute(req, res, raw, row, project) {
    if (req.method !== 'POST') return page(res, 200, views.stopPage({ project, token: raw, kind: row.kind }))
    const form = await readForm(req)
    const action = form?.get('action')
    let state = null
    if (row.kind === 'digest') {
      if (action === 'digest_off') { db.projectUpdate(project.id, { notify: 'off' }); state = 'digest' }
    } else if (action === 'pause') { if (projects.pause(project, 'storyteller').ok) state = 'pause' }
    else if (action === 'stop') { projects.stop(project); state = 'stop' }
    else if (action === 'resume') { if (projects.resume(project, 'storyteller').ok) state = 'resume' }
    if (state === 'pause') {
      const again = issue(db, { project: project.id, kind: 'stop', now: now() })
      return page(res, 200, views.stopPage({ project, token: again, kind: row.kind, state: 'pause' }).replace('</main>', `<p><a class="ui-btn" href="/stop/${again}">${esc(t('stop.resume'))}</a></p>\n</main>`))
    }
    return page(res, 200, views.stopPage({ project: db.projectGet(project.id), token: raw, kind: row.kind, state }))
  }

  return { handle }
}
