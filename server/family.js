// Family Circle: the people around the storyteller who read the stories. Three things:
//   - the family read link (/f/<link>): anyone with it reads the book, no account; one for each project; the organizer can
//     switch it off or rotate it (the old link stops, nothing else changes);
//   - invited family members: named people the organizer invites by email; they sign in (or make their account from the
//     invitation), read the same stories in the app (/app/shared/<id>) and may leave a Love or a short warm note beside a story;
//   - suggested questions: a member may suggest a question; it waits in the organizer's inbox and goes nowhere until the
//     organizer approves it, which only sets it as the project's next question (the usual preview and swap still apply).
// Everything new here is switched by FAMILY_ENABLED; reading is never limited (an existing link keeps working with the
// switch off). Storytellers never see any of it.
import { newId } from './db.js'
import { LINK, isEmail, mailName } from './mail.js'
import { issue, find } from './tokens.js'
import { clean, SENDS_PER_DAY } from './projects.js'

export const MAX_MEMBERS = 10
export const MAX_NOTE = 400
export const MAX_SUGGESTION = 300
export const NOTES_PER_STORY = 5
export const PENDING_PER_MEMBER = 3
export const PENDING_PER_PROJECT = 30
const DAY = 86400e3

export function createFamily({ db, emails, signer, log, projects, enabled: on = true, now = Date.now }) {
  const enabled = () => on

  /** The read link of a project as it stands: { on, path } (path: the address to share, once on). */
  const link = (project) => { const token = signer.family(project); return { on: Boolean(token), path: token ? `/f/${token}` : null } }

  /** Switches the read link on (or rotates it: the old link stops working). { ok } or { error: 'off' }. */
  function setLink(project, mode) {
    if (!enabled()) return { error: 'off' }
    const e = project.family_epoch || 0
    const on = e > 0
    let next
    if (mode === 'off') { if (!on) return { ok: true }; next = -e }
    else if (mode === 'rotate') next = Math.abs(e) + 1
    else { if (on) return { ok: true }; next = Math.abs(e) + 1 }
    db.projectUpdate(project.id, { family_epoch: next })
    log.info(next > 0 ? 'a family read link was made' : 'a family read link was switched off', { event: next > 0 ? 'family.link_on' : 'family.link_off', project: project.id })
    return { ok: true }
  }

  /** Invites a family member by email. input: { name, email }. { ok, mail } or { error }. */
  async function invite(project, organizer, input) {
    if (!enabled()) return { error: 'off' }
    const name = mailName(input.name, { max: 60 })
    const email = String(input.email || '').trim().toLowerCase()
    if (!name || !isEmail(email)) return { error: 'invalid' }
    if (email === String(organizer.email || '').toLowerCase()) return { error: 'invalid' }
    let member = db.memberByEmail(project.id, email)
    if (member?.accepted_at) return { error: 'exists' }
    if (member && now() - member.invited_at < DAY) return { error: 'wait' }
    if (db.sendsToday(project.owner_id) >= SENDS_PER_DAY) return { error: 'wait' }
    if (!member) {
      if (db.memberCount(project.id) >= MAX_MEMBERS) return { error: 'limit' }
      member = { id: newId(), project_id: project.id, name, email, invited_at: now() }
      db.memberCreate(member)
    } else {
      db.memberUpdate(member.id, { name, invited_at: now() })
      member = { ...member, name, invited_at: now() }
    }
    db.tokenRevoke(project.id, ['invite'], member.id)
    const raw = issue(db, { project: project.id, kind: 'invite', prompt: member.id, now: now() })
    db.noteSend(project.owner_id) // before the send: invitations sent at once must not all pass the daily limit
    const r = await emails.invite(project, member, raw, organizer)
    if (r.status === 'skipped') db.unnoteSend(project.owner_id)
    log.info('a family member was invited', { event: 'family.invited', project: project.id, status: r.status })
    return { ok: true, mail: r.status }
  }

  /** Takes the invitation of a link for the signed-in person. { ok, project } or { error: 'gone' | 'used' | 'owner' }. */
  function accept(raw, user) {
    const row = find(db, raw, 'invite')
    const member = row && db.memberGet(row.prompt_id)
    const project = member && db.projectGet(member.project_id)
    if (!project) return { error: 'gone' }
    if (project.owner_id === user.sub) return { error: 'owner', project }
    if (member.user_id && member.user_id !== user.sub) return { error: 'used' }
    if (!member.user_id) {
      if (db.memberOfUser(project.id, user.sub)) return { ok: true, project } // already a member through another invitation
      db.memberUpdate(member.id, { user_id: user.sub, accepted_at: now() })
      log.info('a family member joined', { event: 'family.joined', project: project.id })
    }
    return { ok: true, project }
  }

  function removeMember(project, id) {
    const member = db.memberGet(id)
    if (!member || member.project_id !== project.id) return { error: 'gone' }
    db.tokenRevoke(project.id, ['invite'], member.id)
    db.memberDelete(member.id, project.id)
    return { ok: true }
  }

  /** A member's Love (a second one takes it back) or warm note on a story. { ok } or { error }. */
  async function react(project, member, story, { kind, text }) {
    if (!enabled()) return { error: 'off' }
    if (!story || story.project_id !== project.id) return { error: 'gone' }
    if (kind === 'love') {
      if (!db.noteCreate({ id: newId(), story_id: story.id, project_id: project.id, member_id: member.id, kind: 'love', text: '' })) db.loveRemove(story.id, member.id)
      return { ok: true }
    }
    const body = clean(text, MAX_NOTE + 1)
    if (!body || body.length > MAX_NOTE || LINK.test(body)) return { error: 'invalid' }
    if (db.noteCountBy(story.id, member.id) >= NOTES_PER_STORY) return { error: 'limit' }
    db.noteCreate({ id: newId(), story_id: story.id, project_id: project.id, member_id: member.id, kind: 'note', text: body })
    return { ok: true }
  }

  /** A suggested question from a member. { ok } or { error }. */
  async function suggest(project, member, text) {
    if (!enabled()) return { error: 'off' }
    if (!project.suggestions_on || ['stopped', 'preserved'].includes(project.status)) return { error: 'closed' }
    const body = clean(text, MAX_SUGGESTION + 1)
    if (!body || body.length > MAX_SUGGESTION || LINK.test(body)) return { error: 'invalid' }
    if (db.suggestionsPendingBy(project.id, member.id) >= PENDING_PER_MEMBER || db.suggestionsPending(project.id) >= PENDING_PER_PROJECT) return { error: 'limit' }
    db.suggestionCreate({ id: newId(), project_id: project.id, member_id: member.id, text: body })
    return { ok: true }
  }

  /** The organizer's answer to a suggestion: 'approve' (it becomes the next question) or 'decline'. { ok } or { error }. */
  function decide(project, id, action) {
    const s = db.suggestionGet(id)
    if (!s || s.project_id !== project.id || s.status !== 'pending') return { error: 'gone' }
    if (action === 'approve') {
      const r = projects.setCustomQuestion(project, s.text)
      if (!r.ok) return { error: 'cannot' }
      db.suggestionSet(s.id, project.id, 'approved')
      return { ok: true }
    }
    db.suggestionSet(s.id, project.id, 'declined')
    return { ok: true }
  }

  /** "Enable question suggestions": the organizer's switch for this project. { ok } or { error }. */
  async function setSuggestions(project, on) {
    if (!enabled()) return { error: 'off' }
    db.projectUpdate(project.id, { suggestions_on: on ? 1 : 0 })
    return { ok: true }
  }

  return { enabled, link, setLink, invite, accept, removeMember, react, suggest, decide, setSuggestions }
}
