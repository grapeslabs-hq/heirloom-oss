// When the next question is due, in the storyteller's own time zone: the preferred weekday (or day of the month) at the
// preferred hour, local time. No dependency: Intl knows the zones.

const DAY = 86400e3
export const CADENCES = Object.freeze(['weekly', 'biweekly', 'monthly'])

/** Whether `tz` is a time zone name Intl knows. */
export function validZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

/** The zone's offset from UTC at an instant, in ms. */
function offset(tz, at) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    .formatToParts(new Date(at)).map((p) => [p.type, Number(p.value)]))
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(at / 1000) * 1000
}

/** The local calendar date of an instant: { y, m, d, weekday (0 Sunday) }. */
export function localDate(tz, at) {
  const d = new Date(at + offset(tz, at))
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), weekday: d.getUTCDay() }
}

/** The instant of a local date and hour in the zone. */
export function zonedTime(tz, y, m, d, hour) {
  const guess = Date.UTC(y, m - 1, d, hour)
  const first = guess - offset(tz, guess)
  return guess - offset(tz, first)
}

const pad = (n) => String(n).padStart(2, '0')
/** '2026-12-27': the local date of an instant; it names the period of a question (UNIQUE with the project). */
export function periodKey(tz, at) {
  const { y, m, d } = localDate(tz, at)
  return `${y}-${pad(m)}-${pad(d)}`
}

/**
 * The first moment strictly after `after` that is the preferred `day` at `hour` local: weekly and biweekly use the weekday
 * (0 Sunday to 6), monthly the day of the month (1 to 28).
 */
export function nextOccurrence({ after, tz, cadence, day, hour }) {
  const start = localDate(tz, after)
  for (let i = 0; i < 70; i++) {
    const probe = new Date(Date.UTC(start.y, start.m - 1, start.d + i))
    const hit = cadence === 'monthly' ? probe.getUTCDate() === day : probe.getUTCDay() === day
    if (!hit) continue
    const at = zonedTime(tz, probe.getUTCFullYear(), probe.getUTCMonth() + 1, probe.getUTCDate(), hour)
    if (at > after) return at
  }
  return after + 7 * DAY
}

/** The send after one that was due at `scheduled` (or, when Heirloom was late, after now): a week, two weeks or a month on. */
export function followingOccurrence(project, scheduled, now) {
  const base = Math.max(scheduled, now)
  const skip = { weekly: 3, biweekly: 10, monthly: 15 }[project.cadence] ?? 3
  return nextOccurrence({ after: base + skip * DAY, tz: project.timezone, cadence: project.cadence, day: project.cadence_day, hour: project.cadence_hour })
}
