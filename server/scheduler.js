// The scheduler: every ten minutes, send what is due. In the app's own process, because Heirloom is one process with one
// database. Idempotent: a question is one row per project and period (UNIQUE), marked sent only after the mail server took
// the email, so a restart between two runs never asks the same question twice.
//
// What it does, in order: the questions that are due (projects that are active and whose next date has come), the reminders
// the storyteller asked for and the one gentle nudge (only for those who opted in), and the organizers' weekly summaries.
// Each run logs `scheduler.run` with counts only: never an address, a name or a word of a story.
import { followingOccurrence } from './schedule-time.js'
import { PREVIEW_AHEAD } from './projects.js'

const DAY = 86400e3
export const NUDGE_AFTER = 4 * DAY
export const MAX_ATTEMPTS = 6

export function createScheduler({ db, projects, emails, media, log, now = Date.now, everyMs = 10 * 60e3 }) {
  let running = null
  let timer = null

  // Three days ahead the next question is made (by the AI when the project asks for it, else from the bank), so the
  // organizer can look at it, change it or replace it before the storyteller ever sees it.
  async function previews(counts) {
    for (const project of db.projectsDue(now() + PREVIEW_AHEAD)) {
      if (project.next_prompt_at <= now() || db.promptQueued(project.id)) continue
      if (await projects.prepare(project)) counts.previews++
    }
  }

  async function questions(counts) {
    for (const project of db.projectsDue(now())) {
      const prompt = await projects.prepare(project)
      if (!prompt) continue
      counts.due++
      if (prompt.sent_at) { // asked already for this period (the answer-now question): only the date moves on
        db.projectUpdate(project.id, { next_prompt_at: followingOccurrence(project, project.next_prompt_at, now()) })
        continue
      }
      const r = await emails.prompt(project, prompt)
      if (r.status === 'sent') {
        db.promptUpdate(prompt.id, { sent_at: now() })
        db.projectUpdate(project.id, { next_prompt_at: followingOccurrence(project, project.next_prompt_at, now()) })
        counts.sent++
      } else if (r.status === 'skipped') counts.skipped++
      else {
        counts.failed++
        const attempts = prompt.attempts + 1
        db.promptUpdate(prompt.id, { attempts })
        if (attempts >= MAX_ATTEMPTS) { // give this period up; the storyteller is never mailed twice for one question
          db.promptUpdate(prompt.id, { skipped_at: now(), sent_at: now() })
          db.projectUpdate(project.id, { next_prompt_at: followingOccurrence(project, project.next_prompt_at, now()) })
          log.warn('a question was given up after repeated failures', { event: 'scheduler.gave_up', project: project.id })
        }
      }
    }
  }

  async function reminders(counts) {
    for (const project of db.projectsActive()) {
      const asked = db.promptsReminding(project.id, now())
      const quiet = project.nudge ? db.promptsToNudge(project.id, now() - NUDGE_AFTER) : []
      for (const prompt of [...asked, ...quiet.filter((q) => !asked.some((a) => a.id === q.id))]) {
        const r = await emails.prompt(project, prompt, { again: true })
        if (r.status === 'sent') { db.promptUpdate(prompt.id, { nudged_at: now(), remind_at: null }); counts.nudges++ }
        else if (r.status === 'skipped') counts.skipped++
        else counts.failed++
      }
    }
  }

  async function summaries(counts) {
    for (const project of db.projectsWeekly()) {
      const since = project.digest_sent_at ?? project.created_at
      if (now() - since < 7 * DAY) continue
      const n = db.storiesSince(project.id, since)
      if (!n) continue
      const r = await emails.organizer(project, db.contactOf(project.owner_id), { count: n, since })
      if (r.status === 'sent') { db.projectUpdate(project.id, { digest_sent_at: now() }); counts.digests++ }
      else if (r.status === 'skipped') counts.skipped++
      else counts.failed++
    }
  }

  /** One pass; a second call while one is going waits for it. Never rejects. */
  function run() {
    if (running) return running
    running = (async () => {
      const counts = { previews: 0, due: 0, sent: 0, nudges: 0, digests: 0, skipped: 0, failed: 0 }
      try { await previews(counts); await questions(counts); await reminders(counts); await summaries(counts); await media.flush() } catch (e) { log.error('a scheduler run failed', { event: 'scheduler.failed', err: e }) }
      log.info('scheduler run', { event: 'scheduler.run', ...counts })
      return counts
    })().finally(() => { running = null })
    return running
  }

  return {
    run,
    start() { if (!timer) { timer = setInterval(run, everyMs); timer.unref?.(); setTimeout(run, 30_000).unref?.() } },
    stop() { if (timer) clearInterval(timer); timer = null },
  }
}
