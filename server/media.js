// Voice memos and photos of an answer: server/storage.js keeps the bytes on disk, this module keeps the rules and the
// object id in the table `media`. The browser sends the bytes with a signed address (reserve, then PUT, then complete);
// they count against the organizer's limit (STORAGE_LIMIT_MB), whoever uploads. A file is shown through a short-lived
// address made after the caller's own check. Every way a file goes away (a story, a storyteller, an account, an upload
// never completed) puts its object in the table `storage_deletes`, which is emptied right after and every ten minutes: a
// failure never loses the intention.
import { newId } from './db.js'
import { PROBLEMS } from './storage.js'

export const MAX_PHOTOS = 5
export const MAX_MEMOS = 1
const TYPES = Object.freeze({
  photo: ['image/jpeg', 'image/png', 'image/webp'],
  audio: ['audio/mp4', 'audio/webm', 'audio/ogg', 'audio/mpeg'],
})
const HOUR = 3600e3

export function createMedia({ db, files, log, now = Date.now }) {
  const max = (kind) => (kind === 'audio' ? MAX_MEMOS : MAX_PHOTOS)

  /**
   * Reserve room for one file of an answer. input: { kind, size, contentType, sha256, seconds }. Answers
   * { ok: true, id, ticket: { uploadURL, headers } } or { error }: 'off' (FILES_ENABLED=false), 'type', 'size', 'count',
   * 'seconds', 'quota' (the organizer's storage is full), 'refused'.
   */
  async function reserve(project, prompt, input) {
    const kind = input?.kind === 'audio' ? 'audio' : input?.kind === 'photo' ? 'photo' : null
    const type = String(input?.contentType || '').split(';')[0].trim().toLowerCase()
    const size = Number(input?.size)
    if (!kind || !TYPES[kind].includes(type)) return { error: 'type' }
    if (!Number.isInteger(size) || size < 1) return { error: 'size' }
    if (!/^[a-f0-9]{64}$/.test(String(input?.sha256 || ''))) return { error: 'size' }
    if (!files.enabled()) return { error: 'off' }
    if (size > files.storage.maxFileBytes) return { error: 'size' }
    if (kind === 'audio' && !(Number(input.seconds) <= files.audioMaxMinutes() * 60 + 2)) return { error: 'seconds' }
    if (db.mediaCount(prompt.id, kind) >= max(kind)) return { error: 'count' }
    const r = await files.storage.createUpload({ userID: project.owner_id, size, contentType: type, sha256: input.sha256 })
    if (!r.ok) {
      if (r.status === 409 && r.type === PROBLEMS.quota) { db.projectUpdate(project.id, { storage_full_at: now() }); return { error: 'quota' } }
      if (r.status === 413 || r.status === 422) return { error: r.status === 413 ? 'size' : 'type' }
      return { error: r.status === 0 || r.status >= 500 ? 'unavailable' : 'refused' }
    }
    const id = newId()
    db.mediaCreate({ id, project_id: project.id, prompt_id: prompt.id, kind, object_id: r.ticket.objectID, content_type: type, size, seconds: kind === 'audio' ? Math.round(Number(input.seconds)) : null, status: 'reserved' })
    return { ok: true, id, ticket: { uploadURL: r.ticket.uploadURL, headers: r.ticket.headers } }
  }

  /** The bytes arrived (the browser says so): their length and SHA-256 are checked, and only then the file counts. { ok } or { error }. */
  async function complete(project, prompt, id) {
    const m = db.mediaGet(id)
    if (!m || m.prompt_id !== prompt.id || m.project_id !== project.id) return { error: 'gone' }
    if (m.status === 'ready') return { ok: true, media: m }
    const r = await files.storage.completeUpload(m.object_id)
    if (!r.ok) {
      if (r.status === 422) { await drop(m); return { error: 'type' } } // discarded
      return { error: r.status === 409 ? 'retry' : 'unavailable' }
    }
    db.mediaReady(m.id)
    if (project.storage_full_at) db.projectUpdate(project.id, { storage_full_at: null })
    return { ok: true, media: db.mediaGet(m.id) }
  }

  /** Deletes the stored file, or queues it; the row goes either way. */
  async function drop(m) {
    db.mediaDelete(m.id)
    db.storageDeleteAdd(m.object_id)
    await flush()
  }

  /** One stored file of an answer, removed by whoever may (the caller checked). */
  async function remove(project, prompt, id) {
    const m = db.mediaGet(id)
    if (!m || m.prompt_id !== prompt.id || m.project_id !== project.id) return { error: 'gone' }
    await drop(m)
    return { ok: true }
  }

  /** A short-lived link to a stored file of the project. { url } or { error: 'gone' | 'unavailable' }. */
  async function link(project, id, promptId = null) {
    const m = db.mediaGet(id)
    if (!m || m.project_id !== project.id || (promptId && m.prompt_id !== promptId) || m.status !== 'ready') return { error: 'gone' }
    const r = await files.storage.link(m.object_id, m.content_type)
    if (r.missing) return { error: 'gone' }
    return r.url ? { url: r.url, media: m } : { error: 'unavailable' }
  }

  let flushing = null
  /**
   * Empties the queue of objects to delete (and first queues reservations never completed after an hour). Runs whatever the
   * switch says: removing is not a feature. Never throws; a second call waits for the first.
   */
  function flush() {
    if (flushing) return flushing
    flushing = (async () => {
      try {
        for (const m of db.mediaStale(now() - HOUR)) { db.mediaDelete(m.id); db.storageDeleteAdd(m.object_id) }
        let left = 0
        for (const d of db.storageDeletes()) {
          const r = await files.storage.deleteObject(d.objectID)
          if (r.ok) db.storageDeleteDone(d.objectID)
          else { db.storageDeleteTried(d.objectID); left++ }
        }
        if (left) log.warn('some files could not be deleted yet', { event: 'storage.delete_pending', count: left })
        return left
      } catch (e) {
        log.error('deleting stored files failed', { event: 'storage.delete_failed', err: e })
        return -1
      }
    })()
    // Reset from outside: with nothing to delete the function above ends before `flushing` is assigned, so a reset inside
    // it would be overwritten and no later call would ever delete anything.
    void flushing.then(() => { flushing = null })
    return flushing
  }

  return { reserve, complete, remove, link, flush, ofPrompt: (promptId) => db.mediaOfPrompt(promptId) }
}
