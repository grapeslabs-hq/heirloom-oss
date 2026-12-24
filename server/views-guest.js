// The storyteller's pages (no account): the welcome handshake, the question, the thank-you, the stop page and the page
// for a link that does not work. Calm, large type, one clear button each, no sign-in, no account chrome,
// in the storyteller's language. Plain forms, so they work without JavaScript; public/storyteller.js
// only saves the draft as they type. The address of each page holds the capability link: these pages are never cached,
// never indexed, and send no referrer.
import { t, currentLanguage } from './i18n.js'
import { esc } from './html.js'
import { layout } from './views.js'
import { dateText } from './emails.js'
import { icon, initials } from './icons.js'

const avatar = (name) => `<span class="avatar" aria-hidden="true">${esc(initials(name))}</span>`

const frame = (p, body, { title, extra = [], scripts = [] } = {}) => layout({
  title: title || t('app.name'), guest: true, bodyClass: `guest${p?.large_text ? ' big' : ''}`, scripts, styles: extra,
  body: `<main class="guest-main">\n${body}\n</main>`,
})

const weekday = (d) => new Intl.DateTimeFormat(currentLanguage(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + d)))
const opt = (v, l, sel) => `<option value="${v}"${sel ? ' selected' : ''}>${esc(l)}</option>`

/** The page for a link that is unknown, expired or revoked: never says which. */
export const closedPage = () => frame(null, `<h1>${esc(t('guest.closed.title'))}</h1><p class="lead">${esc(t('guest.closed.text'))}</p>`, { title: t('guest.closed.title') })

/** The handshake: who asks, their note, how it works, what happens to the answers, and the choice. */
export function welcomePage({ project: p, token, organizer, ai = false, voiceTest = false }) {
  const first = dateText(p.next_prompt_at || Date.now(), currentLanguage(), p.timezone)
  const dayField = p.cadence === 'monthly'
    ? `<select id="day" name="day">${Array.from({ length: 28 }, (_, i) => opt(i + 1, String(i + 1), i + 1 === p.cadence_day)).join('')}</select>`
    : `<select id="day" name="day">${Array.from({ length: 7 }, (_, i) => opt(i, weekday(i), i === p.cadence_day)).join('')}</select>`
  const steps = [1, 2, 3].map((n) => `<li><span class="n">${n}</span><span><b>${esc(t(`guest.welcome.step${n}.title`))}</b><span>${esc(t(`guest.welcome.step${n}.text`, { organizer }))}</span></span></li>`).join('')
  return frame(p, `<p class="from">${avatar(organizer)}<span>${esc(t('guest.welcome.from', { organizer }))}</span></p>
<h1>${esc(t('guest.welcome.title', { name: p.storyteller_name }))}</h1>
<p class="lead">${esc(t('guest.welcome.lead', { organizer }))}</p>
${p.intro_note ? `<blockquote class="note">${esc(p.intro_note)}<cite>${esc(organizer)}</cite></blockquote>` : ''}
<ol class="welcome-steps">${steps}</ol>
<div class="privacy-note"><p>${esc(t('guest.welcome.privacy', { organizer }))}</p>${ai ? `<p>${esc(t('guest.welcome.ai'))}</p>` : ''}<p>${esc(t('guest.welcome.stop'))}</p></div>
<form method="post" action="/s/${esc(token)}" class="stack card">
<input type="hidden" name="action" value="confirm">
<h2>${esc(t('guest.welcome.choose'))}</h2>
<p class="field"><label for="day">${esc(t(p.cadence === 'monthly' ? 'guest.welcome.monthday' : 'guest.welcome.day'))}</label>${dayField}</p>
<label class="choice"><input type="checkbox" name="large" value="1"${p.large_text ? ' checked' : ''}> ${esc(t('guest.welcome.large'))}</label>
<label class="choice"><input type="checkbox" name="nudge" value="1"> ${esc(t('guest.welcome.nudge'))}</label>
${voiceTest ? `<div class="voice-test" data-voice-test hidden data-t-start="${esc(t('guest.welcome.voice_test'))}" data-t-stop="${esc(t('guest.welcome.voice_stop'))}" data-t-ok="${esc(t('guest.welcome.voice_ok'))}" data-t-denied="${esc(t('media.mic_denied'))}"><button type="button" class="ui-btn" data-voice-button>${icon('mic', 18)} ${esc(t('guest.welcome.voice_test'))}</button><input type="hidden" name="voice_test" value="0"><span class="hint" role="status" aria-live="polite"></span><audio controls hidden></audio></div>` : ''}
<fieldset class="field"><legend>${esc(t('guest.welcome.first'))}</legend>
<label class="choice"><input type="radio" name="when" value="now" checked> ${esc(t('guest.welcome.first_now'))}</label>
<label class="choice"><input type="radio" name="when" value="later"> ${esc(t('guest.welcome.first_later', { date: first }))}</label>
</fieldset>
<p class="actions"><button class="ui-btn ui-btn-primary ui-btn-big">${esc(t('guest.welcome.confirm'))}</button></p>
</form>
<form method="post" action="/s/${esc(token)}"><input type="hidden" name="action" value="decline"><button class="linklike">${esc(t('guest.welcome.decline'))}</button></form>`, { title: t('guest.welcome.page'), scripts: voiceTest ? ['/voice-test.js'] : [] })
}

const seal = (name) => `<div class="seal" aria-hidden="true">${icon(name, 44)}</div>`
export const confirmedPage = (p) => frame(p, `<div class="thanks">${seal('check')}<h1>${esc(t('guest.confirmed.title'))}</h1><p class="lead">${esc(t('guest.confirmed.text', { date: dateText(p.next_prompt_at, currentLanguage(), p.timezone) }))}</p></div>`, { title: t('guest.confirmed.title') })
export const declinedPage = (p) => frame(p, `<div class="thanks"><h1>${esc(t('guest.declined.title'))}</h1><p class="lead">${esc(t('guest.declined.text'))}</p></div>`, { title: t('guest.declined.title') })
/** The link of an invitation already answered. */
export const alreadyPage = (p) => frame(p, `<h1>${esc(t('guest.already.title'))}</h1><p class="lead">${esc(t(p.status === 'stopped' ? 'guest.already.stopped' : 'guest.already.text'))}</p>`, { title: t('guest.already.title') })

/** The question and the answer box. `story`: the answer given in the last 48 hours, to be corrected; `notice`: what just happened. */
export function promptPage({ project: p, prompt, token, organizer = '', draft = '', story = null, notice = null, remindOn = null, media = '', ai = false }) {
  const text = story ? story.text_original : draft
  const large = p.large_text ? 'guest.larger_off' : 'guest.larger_on'
  const post = (action, label, cls = 'ui-btn') => `<form method="post" action="/s/${esc(token)}"><input type="hidden" name="action" value="${action}"><button class="${cls}">${esc(label)}</button></form>`
  return frame(p, `<p class="from">${organizer ? avatar(organizer) : ''}<span>${esc(organizer ? t('guest.prompt.from', { organizer, name: p.storyteller_name }) : t('guest.prompt.hello', { name: p.storyteller_name }))}</span></p>
<div class="question-card">
<span class="eyebrow">${esc(t('guest.prompt.eyebrow'))}</span>
<h1 class="question">${esc(prompt.question)}</h1>
${ai ? `<p class="ai-note">${esc(t('guest.prompt.ai'))}</p>` : ''}
</div>
${notice ? `<p class="flash" role="status">${esc(t(`guest.notice.${notice}`, { date: remindOn || '' }))}</p>` : ''}
${story ? `<p class="meta">${esc(t('guest.prompt.edit_note'))}</p>` : ''}
<p class="answer-ways">${esc(t(media ? 'guest.prompt.ways' : 'guest.prompt.ways_text'))}</p>
${media}
<form method="post" action="/s/${esc(token)}" class="stack" id="answer" data-draft="/s/${esc(token)}/draft">
<input type="hidden" name="action" value="answer">
<p class="field"><label for="text" class="sr">${esc(t('guest.prompt.label'))}</label><textarea id="text" name="text" rows="10" maxlength="10000" placeholder="${esc(t('guest.prompt.placeholder'))}">${esc(text)}</textarea><span class="hint" id="saved" aria-live="polite" data-saved="${esc(t('guest.prompt.saved'))}"></span></p>
<p class="actions"><button class="ui-btn ui-btn-primary ui-btn-big">${esc(story ? t('guest.prompt.update') : t('guest.prompt.send'))}</button></p>
</form>
<div class="other">
<p class="meta">${esc(t('guest.prompt.not_this'))}</p>
<div class="row">
${story ? '' : post('swap', t('guest.prompt.swap'))}
${story ? '' : post('remind', t('guest.prompt.remind'))}
${story ? '' : post('skip', t('guest.prompt.skip'))}
${post('pause', t('guest.prompt.pause'))}
${post('large', t(large))}
</div>
<details class="stop-details"><summary>${esc(t('guest.prompt.stop_summary'))}</summary>
<p>${esc(t('guest.prompt.stop_text'))}</p>
${post('stop', t('guest.prompt.stop'))}
</details>
</div>`, { title: t('guest.prompt.page'), scripts: ['/storyteller.js', ...(media ? ['/uploader.js'] : [])] })
}

export const thanksPage = ({ project: p, token, organizer = '' }) => frame(p, `<div class="thanks">${seal('heart')}<h1>${esc(t('guest.thanks.title'))}</h1><p class="lead">${esc(organizer ? t('guest.thanks.text_from', { organizer }) : t('guest.thanks.text'))}</p>${p.next_prompt_at && p.status === 'active' ? `<p>${esc(t('guest.thanks.next', { date: dateText(p.next_prompt_at, currentLanguage(), p.timezone) }))}</p>` : ''}<p class="meta">${esc(t('guest.thanks.edit'))}</p><p class="actions"><a class="ui-btn" href="/s/${esc(token)}">${esc(t('guest.thanks.edit_link'))}</a></p></div>`, { title: t('guest.thanks.title') })
export const messageGuest = (p, titleKey, textKey, params = {}) => frame(p, `<div class="thanks"><h1>${esc(t(titleKey))}</h1><p class="lead">${esc(t(textKey, params))}</p></div>`, { title: t(titleKey) })

/** The stop page of an email's link: one button for what the email offers; nothing changes on opening it. */
export function stopPage({ project: p, token, kind, state }) {
  const post = (action, label, cls = 'ui-btn') => `<form method="post" action="/stop/${esc(token)}"><input type="hidden" name="action" value="${action}"><button class="${cls}">${esc(label)}</button></form>`
  if (state) return frame(p, `<h1>${esc(t(`stop.done.${state}.title`))}</h1><p class="lead">${esc(t(`stop.done.${state}.text`))}</p>`, { title: t(`stop.done.${state}.title`) })
  if (kind === 'digest') return frame(p, `<h1>${esc(t('stop.digest.title'))}</h1><p class="lead">${esc(t('stop.digest.text'))}</p>${post('digest_off', t('stop.digest.button'), 'ui-btn ui-btn-primary')}`, { title: t('stop.digest.title') })
  if (p.status === 'paused' && p.paused_by === 'storyteller') return frame(p, `<h1>${esc(t('stop.paused.title'))}</h1><p class="lead">${esc(t('stop.paused.text'))}</p>${post('resume', t('stop.resume'), 'ui-btn ui-btn-primary')}${post('stop', t('stop.stop'))}`, { title: t('stop.paused.title') })
  if (p.status === 'active') return frame(p, `<h1>${esc(t('stop.title'))}</h1><p class="lead">${esc(t('stop.text'))}</p>${post('pause', t('stop.pause'), 'ui-btn ui-btn-primary')}${post('stop', t('stop.stop'))}`, { title: t('stop.title') })
  if (p.status === 'awaiting') return frame(p, `<h1>${esc(t('stop.title'))}</h1><p class="lead">${esc(t('stop.text_awaiting'))}</p>${post('stop', t('stop.stop'), 'ui-btn ui-btn-primary')}`, { title: t('stop.title') })
  return frame(p, `<h1>${esc(t('stop.done.stop.title'))}</h1><p class="lead">${esc(t('stop.done.stop.text'))}</p>`, { title: t('stop.done.stop.title') })
}
