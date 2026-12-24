// Capability links: a long random token in an email or a link, stored only as its SHA-256. The raw
// token exists in the outgoing message (or the link the organizer copies) and nowhere else, so a copy of the database
// cannot be used to open anything.
import { randomBytes, createHash } from 'node:crypto'

/** What each kind of link may do, and how long it lives (days); null: until revoked. */
export const KINDS = Object.freeze({
  welcome: { days: 30 }, // confirm or decline the invitation
  prompt: { days: 60 }, // answer one question (48 hours of editing after the answer: GRACE_MS)
  stop: { days: null }, // pause or stop the emails: long lived, for old emails; replaced when the questions resume
  digest: { days: null }, // the organizer's one-click stop of notification emails
  invite: { days: 30 }, // a family member's invitation (Family Circle): signs them in and joins them to the project
})

/** How long a storyteller may reopen an answered question to fix a typo or add to it. */
export const GRACE_MS = 48 * 3600e3

/** A new token: 32 random bytes, URL safe (43 characters). */
export const newToken = () => randomBytes(32).toString('base64url')

/** The only thing stored of a token. */
export const hashToken = (raw) => createHash('sha256').update(String(raw)).digest('hex')

const SHAPE = /^[A-Za-z0-9_-]{43}$/

/** Creates a token for a project and returns the raw value (to put in the message); the database keeps its hash. */
export function issue(db, { project, kind, prompt = null, now = Date.now() }) {
  const raw = newToken()
  const days = KINDS[kind]?.days
  db.tokenCreate({ hash: hashToken(raw), project_id: project, kind, prompt_id: prompt, expires_at: days ? now + days * 86400e3 : null })
  return raw
}

/** The live token row for a raw value of the given kind(s), or null (unknown, wrong kind, revoked or expired). */
export function find(db, raw, ...kinds) {
  if (!SHAPE.test(String(raw || ''))) return null
  const row = db.tokenFind(hashToken(raw))
  return row && kinds.includes(row.kind) ? row : null
}
