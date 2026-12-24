// A word-by-word comparison of the storyteller's original and an organizer's light edit, for the side-by-side view.
// Small texts only: past the limit it answers null and the view shows the two texts without marks.
const LIMIT = 3000

const words = (s) => String(s).split(/(\s+)/).filter((w) => w !== '')

/** [{ text, kind: 'same' | 'removed' | 'added' }] turning `a` into `b`, or null when the texts are too long. */
export function wordDiff(a, b) {
  const x = words(a)
  const y = words(b)
  if (x.length > LIMIT || y.length > LIMIT) return null
  const n = x.length
  const m = y.length
  const l = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) l[i][j] = x[i] === y[j] ? l[i + 1][j + 1] + 1 : Math.max(l[i + 1][j], l[i][j + 1])
  const out = []
  const push = (text, kind) => { const last = out[out.length - 1]; if (last && last.kind === kind) last.text += text; else out.push({ text, kind }) }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (x[i] === y[j]) { push(x[i], 'same'); i++; j++ }
    else if (l[i + 1][j] >= l[i][j + 1]) push(x[i++], 'removed')
    else push(y[j++], 'added')
  }
  while (i < n) push(x[i++], 'removed')
  while (j < m) push(y[j++], 'added')
  return out
}
