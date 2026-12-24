// How Heirloom's emails look: letters on paper. A question is a letter with airmail stripes and a stamp, the invitation an
// open envelope, a new story an open book, the weekly summary a page of its own, a family member's invitation the bound
// book. The type is large and the contrast high on purpose, and there is one button: many of the people who get these are
// old and read on a phone.
//
// The words come from composeEmail() (server/emails.js), which sends the same ones as plain text. The document, the button
// and how pictures travel with a message are server/mail-frame.js. Every value goes through escapeHtml: names, notes and
// questions are other people's words, of any length and in any script.
import { fileURLToPath } from 'node:url'
import { button, createMailImages, escapeHtml, mailDocument, safeLink } from './mail-frame.js'

const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif"
const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
const PAPER = '#f1e8dc'
const CARD = '#fffdf9'
const INK = '#2a2019'
const INK2 = '#5f4d3f'
const TERRA = '#a9542a'

// The pictures are PNG drawings of the SVG files next to them.
export const mailImages = createMailImages(fileURLToPath(new URL('./mail-images', import.meta.url)))

// A word longer than the line breaks instead of making the email wider than the screen.
const WRAP = 'word-break:break-word;overflow-wrap:anywhere;'
// Devanagari needs more room between the lines, and has no italics.
const tall = (s) => /\p{Script=Devanagari}/u.test(s)
const slant = (s) => (/^[\P{L}\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]*$/u.test(s) ? 'font-style:italic;' : '')
const lines = (s) => escapeHtml(s).replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>')
/** A short last word stays with the one before it, and a single letter ("a", "w") with the one after it: no line hangs on one word. */
const together = (s) => s.replace(/ (\S{1,10})$/gm, '\u00a0$1').replace(/(?<=^| )(\p{L}) /gmu, '$1\u00a0')

/** A paragraph. `theirs`: words a person typed, in the direction of their own script. `tag` h2: lines of an even length. */
const p = (text, { tag = 'p', size = 18, color = INK, font = SERIF, line = 1.55, top = 0, weight = 400, extra = '', theirs = false } = {}) => (text
  ? `<${tag}${theirs ? ' dir="auto"' : ''} style="margin:${top}px 0 0;font-family:${font};font-size:${size}px;line-height:${line};font-weight:${weight};color:${color};${extra}${WRAP}">${lines(theirs ? text : together(text))}</${tag}>`
  : '')

/** The headline; a very long question is set smaller, so that the button stays near. */
const headline = (text, { top = 0, theirs = false } = {}) => {
  const long = Array.from(text).length > 160
  return `<h1 class="${long ? 'long' : 'title'}"${theirs ? ' dir="auto"' : ''} style="margin:${top}px 0 0;font-family:${SERIF};font-size:${long ? 30 : 40}px;line-height:${tall(text) ? 1.4 : long ? 1.3 : 1.17};font-weight:600;letter-spacing:${tall(text) ? 'normal' : '-0.01em'};color:${INK};${WRAP}">${lines(text)}</h1>`
}

const cta = ({ label, href }, { top = 28, align = 'left' } = {}) => {
  const html = button({ label: together(label), href, background: TERRA, color: '#ffffff', font: SERIF, size: 20, radius: 14, padding: '20px 34px', align })
  return html && `<div style="padding:${top}px 0 0;">${html}</div>`
}

/** A link in the last lines, or its words alone when the address is not a safe one. `text` marks the words of the link *like this*. */
const linked = ({ text, href }) => {
  const url = safeLink(href)
  const [, before, words, after] = /^([^*]*)\*([^*]+)\*([^*]*)$/.exec(text) || [null, '', text, '']
  return `${escapeHtml(before)}${url ? `<a href="${escapeHtml(url)}" target="_blank" style="color:${INK2};text-decoration:underline;">${escapeHtml(words)}</a>` : escapeHtml(words)}${escapeHtml(after)}`
}

const TABLE = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;">'

/** A picture across the card, its colour also behind it: no seam shows where a client rounds its height. */
const band = (name, color, alt, corners = '6px 6px 0 0', className = '') => `<tr><td bgcolor="${color}" style="background:${color};border-radius:${corners};font-family:${SANS};font-size:16px;color:${INK};">${mailImages.img(name, { alt, fluid: true, className, style: `border-radius:${corners};` })}</td></tr>`

const body = (inner) => `<tr><td class="ui-pad in" style="padding:38px 44px 42px;">${inner}</td></tr>`

// The card keeps its margin and its corners on a phone, like a sheet on a table. The stripes keep their height there.
const PHONE = 'td.ui-flush{padding:16px 14px 0!important}table.ui-flush{border-radius:6px!important}'
  + '.title{font-size:32px!important}.long{font-size:26px!important}.in{padding-top:28px!important;padding-bottom:34px!important}.letter{padding-top:22px!important}'
  + '.ui-wide a{padding-left:12px!important;padding-right:12px!important}'
  + '.stripes{height:12px!important;object-fit:cover}.stamp{width:95px!important;height:91px!important}'

/** `foot`: the last words under the card, each a string or { text, href }. */
const page = ({ language, subject, preheader, rows, foot = [] }) => mailDocument({
  language, subject, preheader, background: PAPER, color: INK, phone: PHONE,
  card: { rows, background: CARD, radius: 6, padding: '32px 14px 0', flush: true },
  foot: { html: foot.map((f) => (typeof f === 'string' ? escapeHtml(together(f)) : linked({ ...f, text: together(f.text) }))).join('<br>'), color: INK2, font: SANS, padding: '28px 44px 40px' },
})

/** A question, and the reminder of one: the letter. `lead` under the greeting, the question as headline, `how` under the button. */
export function questionHtml({ language, subject, preheader, greeting, lead, question, action, how, foot }) {
  const stamp = mailImages.img('stamp', { className: 'stamp' })
  const head = `${TABLE}<tr><td valign="top" style="padding:10px 16px 0 0;">${p(greeting, { size: 20 })}${p(lead, { color: INK2, line: 1.5, top: 2 })}</td><td width="1" valign="top" align="right">${stamp}</td></tr></table>`
  const rows = band('airmail', CARD, '', '6px 6px 0 0', 'stripes')
    + `<tr><td class="ui-pad in letter" style="padding:30px 44px 42px;">${head}${headline(question, { top: 22, theirs: true })}${cta(action)}${p(how, { top: 20 })}</td></tr>`
    + band('airmail', CARD, '', '0 0 6px 6px', 'stripes')
  return page({ language, subject, preheader, rows, foot })
}

/** The invitation to a storyteller: the open envelope, with the organizer's own note when there is one ({ text, from }). */
export function welcomeHtml({ language, subject, preheader, picture, title, greeting, intro, note, action, after, foot }) {
  const box = note
    ? `<div style="padding:24px 0 0;">${TABLE}<tr><td bgcolor="#f5e3d4" style="padding:22px 24px;background:#f5e3d4;border-radius:12px;">${p(note.text, { size: 21, line: 1.45, extra: slant(note.text), theirs: true })}${p(note.from, { size: 17, color: INK2, line: 1.4, top: 8, weight: 600 })}</td></tr></table></div>`
    : ''
  const rows = band('envelope', '#c98a63', picture) + body(headline(title) + p(`${greeting}\n${intro}`, { top: 16 }) + box + cta(action) + p(after, { top: 18 }))
  return page({ language, subject, preheader, rows, foot })
}

/** A new story, to the organizer: the open book, the question, and what the answer holds; never a word of the answer. */
export function storyHtml({ language, subject, preheader, picture, title, greeting, lead, question, holds, action, foot }) {
  const answer = question || holds
    ? `<div style="padding:22px 0 0;">${TABLE}<tr><td style="padding:20px 0 0;border-top:1px solid #e4d6c4;">${p(question, { tag: 'h2', size: 23, line: 1.35, extra: slant(question), theirs: true })}${p(holds, { size: 16, color: INK2, line: 1.45, top: question ? 8 : 0 })}</td></tr></table></div>`
    : ''
  const rows = band('open-book', '#8ba886', picture) + body(headline(title) + p(`${greeting}\n${lead}`, { top: 14 }) + answer + cta(action))
  return page({ language, subject, preheader, rows, foot })
}

/** The weekly summary: the questions that were answered (`stories`: { question, kind, href }), and `more` when there are others. */
export function digestHtml({ language, subject, preheader, title, greeting, lead, stories, more, action, foot }) {
  const row = ({ question, kind, href }) => {
    const url = safeLink(href)
    const words = lines(question)
    return `<tr><td dir="auto" valign="baseline" style="padding:16px 0;font-family:${SERIF};font-size:19px;line-height:1.35;color:${INK};${WRAP}">${url ? `<a href="${escapeHtml(url)}" target="_blank" style="color:${INK};text-decoration:none;">${words}</a>` : words}</td>`
      + `<td valign="baseline" align="right" style="padding:16px 0 16px 16px;font-family:${SERIF};font-size:15px;line-height:1.4;color:${INK2};text-align:right;white-space:nowrap;">${escapeHtml(kind)}</td></tr>`
      + '<tr><td colspan="2" style="border-bottom:1px dotted #b89f86;font-size:0;line-height:0;"></td></tr>'
  }
  const rows = '<tr><td class="ui-pad in" align="center" style="padding:46px 44px 42px;text-align:center;">'
    + `${mailImages.img('heart', { style: 'margin:0 auto;' })}${headline(title, { top: 14 })}${p(`${greeting}\n${lead}`, { color: INK2, line: 1.5, top: 10 })}`
    + `<div style="padding:24px 0 0;text-align:left;">${TABLE}<tr><td colspan="2" height="1" bgcolor="${INK}" style="height:1px;font-size:0;line-height:0;background:${INK};"></td></tr>${stories.map(row).join('')}</table></div>`
    + `${p(more, { size: 16, color: INK2, top: 16 })}${cta(action, { top: 30, align: 'center' })}</td></tr>`
  return page({ language, subject, preheader, rows, foot })
}

/** A family member's invitation to read along: the bound book. */
export function inviteHtml({ language, subject, preheader, picture, title, greeting, intro, action, after }) {
  const rows = band('bound-book', '#e2b46a', picture) + body(headline(title) + p(`${greeting}\n${intro}`, { top: 16 }) + cta(action) + p(after, { size: 17, top: 20 }))
  return page({ language, subject, preheader, rows })
}
