// The pages of the people who read: the family read page (/f/<link>, no account; and /app/shared/<id> for an invited family member
// who is signed in, which adds the Love, the notes and the suggested questions), the audio page a printed QR code opens (/a/<link>),
// and the invitation page. Calm, in the reader's own language, never cached, never indexed.
import { t, currentLanguage } from './i18n.js'
import { esc } from './html.js'
import { layout } from './views.js'
import { dateText } from './emails.js'

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
const day = (ms, tz) => dateText(ms, currentLanguage(), tz || 'UTC', { day: 'numeric', month: 'long', year: 'numeric' })
const paragraphs = (text) => String(text || '').split(/\n{2,}/).filter((x) => x.trim()).map((x) => `<p>${esc(x).replace(/\n/g, '<br>')}</p>`).join('')

const frame = ({ title, body, user = null, scripts = [] }) => layout({
  title, user, guest: !user, bodyClass: 'reader-page', scripts, styles: ['/reader.css'],
  body: `<main class="reader-main">\n${body}\n</main>`,
})

/** One file of a story: a photo (opens large) or a voice memo (a play button; public/player.js plays it from memory). */
function file(base, m) {
  const url = `${base}/${esc(m.id)}`
  if (m.kind === 'photo') return `<li class="media-item media-photo"><a href="${url}"><img src="${url}" alt="" loading="lazy"></a></li>`
  return `<li class="media-item media-audio" data-id="${esc(m.id)}" data-type="${esc(m.content_type)}"><button type="button" class="ui-btn" data-play>${esc(t('media.listen'))}${m.seconds ? ` (${clock(m.seconds)})` : ''}</button><audio controls hidden></audio></li>`
}

/**
 * The family read page. `data`: { project, by, sections: [{ id, title, stories: [story view] }], count } (server/reader.js).
 * `base`: where the files are opened from. `link`: { by: the address of this page } for the Chapter / Decade switch.
 * `member`: null for the read link; for a signed-in family member { csrf, name, post: address of the forms, suggest: bool, paused: bool }.
 */
export function readerPage({ data, base, here, member = null, user = null, notice = null }) {
  const p = data.project
  const jump = data.sections.length > 1 ? `<nav class="reader-jump" aria-label="${esc(t('reader.jump'))}">${data.sections.map((s) => `<a href="#${esc(s.id)}">${esc(s.title)}</a>`).join(' ')}</nav>` : ''
  const switcher = `<p class="reader-by"><a href="${here}?by=chapter"${data.by === 'chapter' ? ' aria-current="true"' : ''}>${esc(t('reader.by_chapter'))}</a> · <a href="${here}?by=decade"${data.by === 'decade' ? ' aria-current="true"' : ''}>${esc(t('reader.by_decade'))}</a></p>`
  const form = (action, fields, label, cls = 'ui-btn') => `<form method="post" action="${member.post}/${action}" class="reader-form"><input type="hidden" name="csrf" value="${esc(member.csrf)}">${fields}<button class="${cls}">${esc(label)}</button></form>`
  const story = (st) => {
    const files = st.files.length ? `<ul class="media-list">${st.files.map((m) => file(base, m)).join('')}</ul>` : ''
    const family = member ? `<div class="reader-notes">
${st.notes.length || st.loves ? `<h4>${esc(t('reader.notes.title'))}</h4>` : ''}
${st.loves ? `<p class="reader-loves">${esc(t('reader.loves', { count: st.loves }))}</p>` : ''}
${st.notes.map((n) => `<p class="reader-note"><strong>${esc(n.from)}</strong> ${esc(n.text)}</p>`).join('')}
${member.paused ? `<p class="hint">${esc(t('reader.paused'))}</p>` : `<div class="reader-actions">${form('love', `<input type="hidden" name="story" value="${esc(st.id)}">`, st.loved ? t('reader.loved') : t('reader.love'), `ui-btn${st.loved ? ' ui-btn-primary' : ''}`)}
<form method="post" action="${member.post}/note" class="reader-form"><input type="hidden" name="csrf" value="${esc(member.csrf)}"><input type="hidden" name="story" value="${esc(st.id)}"><label class="sr" for="n-${esc(st.id)}">${esc(t('reader.note.label'))}</label><input id="n-${esc(st.id)}" name="text" maxlength="400" placeholder="${esc(t('reader.note.label'))}" autocomplete="off" required><button class="ui-btn">${esc(t('reader.note.send'))}</button></form></div>`}
</div>` : ''
    return `<article class="reader-story" id="s-${esc(st.id)}">
<h3>${esc(st.question || t('reader.untitled'))}</h3>
<p class="meta">${esc(day(st.date, p.timezone))}${st.place ? ` · ${esc(st.place)}` : ''}${st.decade ? ` · ${esc(st.decade)}` : ''}</p>
<div class="prose">${paragraphs(st.text)}</div>
${files}
${family}
</article>`
  }
  const sections = data.sections.map((s) => `<section class="reader-section" id="${esc(s.id)}" aria-labelledby="${esc(s.id)}-h"><h2 id="${esc(s.id)}-h">${esc(s.title)}</h2>${s.stories.map(story).join('\n')}</section>`).join('\n')
  const suggest = member?.suggest ? `<section class="card reader-suggest"><h2>${esc(t('reader.suggest.title'))}</h2><p class="hint">${esc(t('reader.suggest.hint', { name: p.storyteller_name }))}</p>${member.paused ? `<p class="hint">${esc(t('reader.paused'))}</p>` : `<form method="post" action="${member.post}/suggest" class="reader-form stack"><input type="hidden" name="csrf" value="${esc(member.csrf)}"><label class="sr" for="suggest">${esc(t('reader.suggest.title'))}</label><textarea id="suggest" name="text" rows="2" maxlength="300" required></textarea><p><button class="ui-btn">${esc(t('reader.suggest.send'))}</button></p></form>`}</section>` : ''
  return frame({
    title: t('reader.title', { name: p.storyteller_name }), user, scripts: ['/player.js'],
    body: `<header class="reader-head"><h1>${esc(t('reader.title', { name: p.storyteller_name }))}</h1>${p.relationship ? `<p class="meta">${esc(p.relationship)}</p>` : ''}<p class="lead">${esc(t('reader.lead', { name: p.storyteller_name }))}</p><p class="hint">${esc(t('reader.private'))}</p></header>
${notice ? `<p class="flash${notice.error ? ' flash-error' : ''}" role="status">${esc(t(notice.key))}</p>` : ''}
${data.count ? `${switcher}\n${jump}` : `<p class="empty">${esc(t('reader.empty', { name: p.storyteller_name }))}</p>`}
<div class="reader-body" data-base="${esc(base)}">
${sections}
</div>
${suggest}`,
  })
}

/** The page a printed QR code opens: one voice memo, who and when, and the words if there are any. */
export function listenPage({ project: p, story, prompt, media, base }) {
  const text = story && (story.text_edited ?? story.text_original)
  return frame({
    title: t('listen.title', { name: p.storyteller_name }), scripts: ['/player.js'],
    body: `<div class="reader-body listen" data-base="${esc(base)}">
<h1>${esc(t('listen.title', { name: p.storyteller_name }))}</h1>
${prompt ? `<p class="next-question">${esc(prompt.question)}</p>` : ''}
<p class="meta">${esc(day(story?.created_at || media.created_at, p.timezone))}</p>
<ul class="media-list">${file(base, media)}</ul>
${text ? `<details class="listen-words"><summary>${esc(t('listen.words'))}</summary><div class="prose">${paragraphs(text)}</div></details>` : ''}
</div>`,
  })
}

/** The invitation page: who invited whom to read what, and the way in (a new account, or the one they have). */
export function invitePage({ project: p, organizer, signUp, signIn }) {
  return frame({
    title: t('invite.title', { organizer }),
    body: `<h1>${esc(t('invite.title', { organizer }))}</h1>
<p class="lead">${esc(t('invite.lead', { organizer, name: p.storyteller_name }))}</p>
<p>${esc(t('invite.how'))}</p>
<p><a class="ui-btn ui-btn-primary ui-btn-big" href="${esc(signUp)}" rel="nofollow">${esc(t('invite.button'))}</a></p>
<p><a href="${esc(signIn)}" rel="nofollow">${esc(t('auth.signin.have_account'))}</a></p>`,
  })
}

export const inviteClosedPage = () => frame({ title: t('invite.closed.title'), body: `<h1>${esc(t('invite.closed.title'))}</h1><p class="lead">${esc(t('invite.closed.text'))}</p>` })
export const readerClosedPage = () => frame({ title: t('reader.closed.title'), body: `<h1>${esc(t('reader.closed.title'))}</h1><p class="lead">${esc(t('reader.closed.text'))}</p>` })
