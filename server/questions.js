// The curated question bank: server/questions/<code>.json, one file per language, the same stable ids in each (a test
// checks it). Four theme packs of 16 warm questions; "open" mixes all four, one from each in turn. Every question has an
// id, so a project never repeats one and a translation can be fixed without losing the history.
import fs from 'node:fs'

const DIR = new URL('./questions/', import.meta.url)
export const THEME_PACKS = Object.freeze(['childhood', 'family', 'work', 'recipes', 'open'])
const PREFIX = { childhood: 'c', family: 'f', work: 'w', recipes: 'r' }
export const LANGS = Object.freeze(['en', 'es', 'fr', 'pt', 'it', 'de', 'sv', 'da', 'hi', 'pl'])

const cache = new Map()
function bank(lang) {
  const code = LANGS.includes(lang) ? lang : 'en'
  if (!cache.has(code)) cache.set(code, JSON.parse(fs.readFileSync(new URL(`${code}.json`, DIR), 'utf8')))
  return cache.get(code)
}

/** Every question id of a pack, in the order it asks them. */
export function packIds(theme) {
  const ids = Object.keys(bank('en'))
  if (theme !== 'open') return ids.filter((id) => id.startsWith(PREFIX[theme] || '?'))
  const by = Object.values(PREFIX).map((p) => ids.filter((id) => id.startsWith(p)))
  const out = []
  for (let i = 0; i < Math.max(...by.map((l) => l.length)); i++) for (const list of by) if (list[i]) out.push(list[i])
  return out
}

/** A question's text in a language (English where a language lacks it); null for an unknown id. */
export const questionText = (id, lang) => bank(lang)[id] ?? bank('en')[id] ?? null

const norm = (s) => String(s).toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')

/** Whether the question touches a topic the organizer asked to skip (a word of 4 letters or more in common). */
export function touchesAvoided(text, avoid) {
  const hay = norm(text)
  return (avoid || []).some((topic) => norm(topic).split(/[^\p{L}\p{N}]+/u).some((w) => w.length >= 4 && hay.includes(w)))
}

/**
 * The next question for a project: the first of its pack not asked yet and not on an avoided topic, in the storyteller's
 * language. When the whole pack was asked, the one asked longest ago comes round again. `used`: ids asked so far, oldest first.
 */
export function pickQuestion({ theme, lang, used = [], avoid = [] }) {
  const ids = packIds(THEME_PACKS.includes(theme) ? theme : 'open')
  const ok = (id) => !touchesAvoided(questionText(id, lang) || '', avoid)
  const fresh = ids.find((id) => !used.includes(id) && ok(id))
  const id = fresh ?? ids.filter(ok).sort((a, b) => used.lastIndexOf(a) - used.lastIndexOf(b))[0] ?? ids[0]
  return { id, text: questionText(id, lang) }
}
