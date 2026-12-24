// Signed links: the family read link (/f/<link>) and the audio QR codes printed in a book (/a/<link>). A link is 43 characters:
// the 16-character ID of what it opens, then 27 characters of an HMAC-SHA-256 over the kind, the ID and the project's generation
// number (`family_epoch`, `qr_epoch`). Nothing is stored for a link, so the organizer can always see the link again, a printed
// QR code never depends on a row that could be lost, and "rotate" or "revoke" is one number: the old links no longer verify.
// (The prompt and welcome links of the storyteller are different: they write, so only their hash is stored, server/tokens.js.)
//
// The key is made once and kept in the database (table meta). That is a choice: a database copy already holds every story, and a
// key kept anywhere else could be lost while the database lives, which would silently break every printed QR code.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const SHAPE = /^([A-Za-z0-9_-]{16})([A-Za-z0-9_-]{27})$/

export function createSigner(db) {
  let key = null
  const secret = () => key ||= Buffer.from(db.metaGet('link_key') || db.metaSetIfMissing('link_key', randomBytes(32).toString('hex')), 'hex')
  const mac = (kind, id, epoch) => createHmac('sha256', secret()).update(`${kind}:${id}:${epoch}`).digest('base64url').slice(0, 27)
  const equal = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

  /** The link for what `id` is, in generation `epoch`. */
  const sign = (kind, id, epoch) => `${id}${mac(kind, id, epoch)}`
  /** { id } when the link is one this server signed for that generation (`epochOf(id)`: the current one, or null), else null. */
  function open(kind, link, epochOf) {
    const hit = SHAPE.exec(String(link || ''))
    if (!hit) return null
    const epoch = epochOf(hit[1])
    if (epoch === null || epoch === undefined) return null
    return equal(hit[2], mac(kind, hit[1], epoch)) ? { id: hit[1] } : null
  }

  return {
    /**
     * The family read link of a project, or null while it is off. `family_epoch`: 1, 2, ... while it is on (the generation:
     * rotating adds one), the same number made negative while it is off (so a revoked link never comes back to life).
     */
    family: (project) => (project.family_epoch > 0 ? sign('f', project.id, project.family_epoch) : null),
    /** The project whose family link this is (it must be on and the generation current), or null. */
    openFamily(link) {
      const hit = open('f', link, (id) => { const e = db.projectGet(id)?.family_epoch; return e > 0 ? e : null })
      return hit ? db.projectGet(hit.id) : null
    },
    /** The audio QR link of a stored voice memo. */
    audio: (media, project) => sign('a', media.id, project.qr_epoch),
    /** The voice memo behind an audio QR link (a stored voice memo of a project whose generation is current), or null. */
    openAudio(link) {
      const hit = open('a', link, (id) => { const m = db.mediaGet(id); return m ? db.projectGet(m.project_id)?.qr_epoch ?? null : null })
      const m = hit && db.mediaGet(hit.id)
      return m && m.kind === 'audio' && m.status === 'ready' ? m : null
    },
  }
}
