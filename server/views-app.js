// The organizer's pages (signed in): home (a first-visit welcome, then the storytellers), the guided setup of a new storyteller,
// one storyteller's page (the next question, the stories, Settings), one story. Plain forms that post and redirect, so every
// page works without JavaScript (every check is the server's); public/setup.js only turns the setup into one step at a time
// with a live preview of the invitation.
import { t, currentLanguage, landingPath } from './i18n.js'
import { esc } from './html.js'
import { layout } from './views.js'
import { LANGS, THEME_PACKS, packIds, questionText } from './questions.js'
import { CADENCES } from './schedule-time.js'
import { dateText } from './emails.js'
import { greeting } from './mail.js'
import { wordDiff } from './diff.js'
import { sharedList } from './views-family.js'
import { icon, initials } from './icons.js'

export const appLayout = (options) => layout(options)

const STATUS_CLASS = { awaiting: 'wait', active: 'on', paused: 'pause', stopped: 'stop', preserved: 'kept' }

/** The status pill of a project; a storyteller's "not right now" reads as Declined. */
export const statusLabel = (p) => (p.status === 'stopped' && p.paused_by === 'declined' ? t('app.status.declined') : t(`app.status.${p.status}`))
const pill = (p) => `<span class="pill pill-${STATUS_CLASS[p.status] || 'wait'}">${esc(statusLabel(p))}</span>`
const avatar = (name, cls = '') => `<span class="avatar${cls ? ` ${cls}` : ''}" aria-hidden="true">${esc(initials(name))}</span>`

export const csrf = (user) => `<input type="hidden" name="csrf" value="${esc(user.csrf)}">`
export const when = (ms, p) => (ms ? dateText(ms, currentLanguage(), p.timezone) : '')
const weekday = (d, style = 'long') => new Intl.DateTimeFormat(currentLanguage(), { weekday: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + d)))
const hourLabel = (h) => new Intl.DateTimeFormat(currentLanguage(), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1, h)))
const langName = (code) => { try { return new Intl.DisplayNames([currentLanguage()], { type: 'language' }).of(code) } catch { return code } }
const nativeName = (code) => { try { return new Intl.DisplayNames([code], { type: 'language' }).of(code) } catch { return code } }
const zones = (() => { try { return Intl.supportedValuesOf('timeZone') } catch { return ['UTC'] } })()
const shortDate = (ms, p) => new Intl.DateTimeFormat(currentLanguage(), { month: 'short', day: 'numeric', timeZone: p.timezone || 'UTC' }).format(new Date(ms))
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
/** The first words of a text, cut at a word, with an ellipsis when it was longer. */
const excerpt = (text, max = 220) => { const chars = Array.from(String(text || '').replace(/\s+/g, ' ').trim()); if (chars.length <= max) return chars.join(''); const cut = chars.slice(0, max).join(''); return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max * 0.6)).replace(/[\s,;:.]+$/, '')}…` }

const FLASH = new Set(['welcome_sent', 'welcome_failed', 'welcome_wait', 'saved', 'question_saved', 'question_swapped', 'question_bad', 'paused', 'resumed', 'story_saved', 'story_restored', 'welcome_skipped', 'story_tidied', 'story_translated', 'ai_limit', 'ai_limit_all', 'ai_unavailable', 'ai_invalid', 'ai_off', 'regenerated', 'regenerate_failed',
  'family_link_on', 'family_link_rotated', 'family_link_off', 'family_invited', 'family_invite_failed', 'family_invite_wait', 'family_invite_exists', 'family_invite_invalid', 'family_invite_limit', 'family_member_removed', 'family_off', 'suggestion_used', 'suggestion_declined', 'suggestion_cannot', 'suggestions_saved', 'note_removed', 'book_saved', 'qr_renewed', 'chapter_moved', 'memoriam'])
const flashLine = (flash) => (flash ? `<p class="flash${/failed|bad|limit|unavailable|invalid|cannot|wait/.test(flash) ? ' flash-error' : ''}" role="status">${esc(t(`flash.${flash}`))}</p>` : '')

const option = (value, label, selected) => `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`
export const field = (id, label, control, hint = '', error = false) => `<p class="field${error ? ' field-error' : ''}"><label for="${id}">${esc(label)}</label>${control}${hint ? `<span class="hint" id="${id}-hint">${esc(hint)}</span>` : ''}${error ? `<span class="error-text" role="alert">${esc(t(`project.error.${error}`))}</span>` : ''}</p>`
/** A radio or checkbox drawn as a selectable card (public/heirloom.css .option). */
const optionCard = ({ type = 'radio', name, value, checked, title, text = '', sample = '', cls = '' }) => `<label class="option${cls ? ` ${cls}` : ''}"><input type="${type}" name="${name}" value="${esc(value)}"${checked ? ' checked' : ''}><span><strong>${esc(title)}</strong>${text ? `<small>${esc(text)}</small>` : ''}${sample ? `<small class="sample">“${esc(sample)}”</small>` : ''}</span></label>`

/** Said where an email would go out, while the server has no mail server (SMTP_HOST): nothing reaches anyone. */
const noMail = (mail) => (mail ? '' : `<p class="flash flash-error" role="status">${esc(t('app.no_mail'))}</p>`)

/** How often and when, in words: "Every week, on Sunday at 10:00". */
export const rhythm = (p) => t('project.rhythm', {
  often: t(`cadence.${p.cadence}`),
  day: p.cadence === 'monthly' ? t('project.rhythm.monthday', { day: p.cadence_day }) : weekday(p.cadence_day),
  time: hourLabel(p.cadence_hour),
})

/**
 * The top of every page of one storyteller: who they are, their status, the rhythm, and the tabs (Stories, Family Circle,
 * Book Studio, Export). `active`: the tab of this page; `nav`: which tabs are on; `tools`: extra buttons.
 */
export function projectHeader(p, { active = 'stories', nav = {}, tools = '' } = {}) {
  const tab = (key, href, label) => `<a href="${href}"${active === key ? ' aria-current="page"' : ''}>${esc(label)}</a>`
  const base = `/app/p/${esc(p.id)}`
  return `<p class="crumb"><a href="/app">${esc(t('app.title'))}</a></p>
<div class="project-head">
  <div class="who-is">${avatar(p.storyteller_name, 'avatar-l')}<div><h1>${esc(p.storyteller_name)} ${pill(p)}</h1><p class="sub">${esc([p.relationship, nativeName(p.language), p.status === 'active' || p.status === 'paused' ? rhythm(p) : ''].filter(Boolean).join(' · '))}</p></div></div>
  ${tools ? `<div class="tools">${tools}</div>` : ''}
</div>
<nav class="tabs" aria-label="${esc(p.storyteller_name)}">${tab('stories', base, t('project.stories.title'))}${nav.family ? tab('family', `${base}/family`, t('project.nav.family')) : ''}${nav.book ? tab('book', `${base}/book`, t('project.nav.book')) : ''}${tab('export', `${base}/export`, t('project.nav.export'))}${p.status === 'preserved' ? tab('preservation', `${base}/preservation`, t('project.nav.preservation')) : ''}</nav>`
}

/** The schedule fields of Settings (cadence, day, hour, time zone, language, theme, topics to skip), as plain fields. */
function scheduleFields(v, errors, prefix) {
  const e = (name) => errors.includes(name) && name
  const cadence = v.cadence || 'weekly'
  const wd = cadence === 'monthly' ? 0 : Number(v.day)
  const md = cadence === 'monthly' ? Number(v.day) : 1
  return [
    `<div class="two">${field(`${prefix}language`, t('project.field.language'), `<select id="${prefix}language" name="language">${LANGS.map((c) => option(c, nativeName(c), c === v.language)).join('')}</select>`, '', e('language'))}
${field(`${prefix}timezone`, t('project.field.timezone'), `<input id="${prefix}timezone" name="timezone" list="${prefix}zones" value="${esc(v.timezone || '')}" autocomplete="off" required><datalist id="${prefix}zones">${zones.map((z) => `<option value="${esc(z)}">`).join('')}</datalist>`, '', e('timezone'))}</div>`,
    `<div class="two">${field(`${prefix}cadence`, t('project.field.cadence'), `<select id="${prefix}cadence" name="cadence">${CADENCES.map((c) => option(c, t(`cadence.${c}`), c === cadence)).join('')}</select>`, '', e('cadence'))}
${field(`${prefix}hour`, t('project.field.hour'), `<select id="${prefix}hour" name="hour">${Array.from({ length: 16 }, (_, i) => i + 6).map((h) => option(h, hourLabel(h), Number(v.hour) === h)).join('')}</select>`)}</div>`,
    `<div class="two">${field(`${prefix}day`, t('project.field.day'), `<select id="${prefix}day" name="day">${Array.from({ length: 7 }, (_, i) => option(i, weekday(i), wd === i)).join('')}</select>`, t('project.hint.day'), e('day'))}
${field(`${prefix}monthday`, t('project.field.monthday'), `<select id="${prefix}monthday" name="monthday">${Array.from({ length: 28 }, (_, i) => option(i + 1, String(i + 1), md === i + 1)).join('')}</select>`, t('project.hint.monthday'))}</div>`,
    field(`${prefix}theme`, t('project.field.theme'), `<select id="${prefix}theme" name="theme">${THEME_PACKS.map((p) => option(p, t(`theme.${p}`), p === v.theme)).join('')}</select>`, '', e('theme')),
    field(`${prefix}avoid`, t('project.field.avoid'), `<textarea id="${prefix}avoid" name="avoid" rows="3" maxlength="700">${esc((v.avoid || []).join('\n'))}</textarea>`, t('project.hint.avoid')),
  ].join('\n')
}

// ---- home

/** What an organizer gets, drawn as a story card: the same on the first visit and on the landing page. */
export function sampleStory() {
  return `<figure class="sample" aria-label="${esc(t('sample.label'))}">
  <span class="eyebrow">${esc(t('sample.eyebrow'))}</span>
  <p class="q">${esc(t('sample.question'))}</p>
  <div class="wave" aria-hidden="true"><span class="play">${icon('play', 14)}</span><span class="bars">${'<i></i>'.repeat(26)}</span><time>3:42</time></div>
  <p class="a">${esc(t('sample.answer'))}</p>
  <figcaption class="by">${avatar(t('sample.name'))}<span>${esc(t('sample.by'))}</span></figcaption>
</figure>`
}

function firstVisit({ user, room }) {
  const name = user?.name ? String(user.name).split(/\s+/)[0] : ''
  const rels = ['mother', 'father', 'grandmother', 'grandfather', 'someone']
  return `<section class="welcome-hero">
  <div>
    <span class="eyebrow">${esc(name ? t('home.first.hello', { name }) : t('home.first.hello_anon'))}</span>
    <h1>${esc(t('home.first.title'))}</h1>
    <p class="lead">${esc(t('home.first.lead'))}</p>
    ${room.room ? `<div class="chips">${rels.map((r) => `<a class="chip" href="/app/new?for=${r}">${esc(t(`home.first.for.${r}`))}</a>`).join('')}</div>
    <p class="meta">${esc(t('home.first.time'))}</p>` : ''}
    <p class="meta"><a href="/guide#getting-started">${esc(t('guide.new_here'))}</a></p>
  </div>
  ${sampleStory()}
</section>
<ol class="steps-row">
  <li><h3>${esc(t('home.step1.title'))}</h3><p>${esc(t('home.step1.text'))}</p></li>
  <li><h3>${esc(t('home.step2.title'))}</h3><p>${esc(t('home.step2.text'))}</p></li>
  <li><h3>${esc(t('home.step3.title'))}</h3><p>${esc(t('home.step3.text'))}</p></li>
</ol>`
}

function projectCard(p) {
  const bits = [t('app.stories', { count: p.story_count })]
  if (p.voice_count) bits.push(t('app.voices', { count: p.voice_count }))
  if (p.photo_count) bits.push(t('app.photos', { count: p.photo_count }))
  if (p.status === 'active' && p.next_prompt_at) bits.push(t('app.next', { date: when(p.next_prompt_at, p) }))
  const quote = p.last_story ? `<p class="project-quote">${esc(excerpt(p.last_story, 180))}</p>` : `<p class="project-quote">${esc(p.status === 'awaiting' ? t('app.card.awaiting', { name: p.storyteller_name }) : t('app.card.none'))}</p>`
  return `<li class="project-card">
  <div class="project-top">${avatar(p.storyteller_name)}<a class="project-link" href="/app/p/${esc(p.id)}"><span class="project-name">${esc(p.storyteller_name)}</span>${p.relationship ? `<span class="project-rel">${esc(p.relationship)}</span>` : ''}</a>${pill(p)}</div>
  ${quote}
  <p class="project-meta">${bits.map((b) => `<span class="tag">${esc(b)}</span>`).join('')}</p>
</li>`
}

export function appPage({ user, projects, shared = [], flash = null, room = { room: true }, mail = true }) {
  const first = !room.reader && !projects.length && !shared.length
  const addCard = room.room
    ? `<li><a class="new-card" href="/app/new"><span class="plus" aria-hidden="true">+</span>${esc(t('app.new'))}<span class="meta">${esc(t('app.new_hint'))}</span></a></li>`
    : ''
  return appLayout({
    title: t('app.title'), user, bodyClass: 'app', settings: false,
    body: `<main class="app-main">
${flashLine(flash)}
${noMail(mail)}
${first ? firstVisit({ user, room }) : `<div class="page-head"><div><h1>${esc(t('app.title'))}</h1><p class="lead">${esc(room.reader ? t('app.reader') : t('app.lead'))}</p></div>${room.room ? `<a class="ui-btn ui-btn-primary" href="/app/new">${esc(t('app.new'))}</a>` : ''}</div>
${projects.length ? `<ul class="project-list">\n${projects.map(projectCard).join('\n')}\n${addCard}\n</ul>` : ''}
${sharedList(shared)}`}
</main>`,
  })
}

// ---- the setup of a new storyteller: five short steps, with a live preview of the invitation

const FOR = { mother: 'mother', father: 'father', grandmother: 'grandmother', grandfather: 'grandfather' }

export function newProjectPage({ user, values = {}, errors = [], zone = 'UTC', ai = false, mail = true, room = { room: true }, forWhom = '' }) {
  const rel = FOR[forWhom] ? t(`setup.rel.${forWhom}`) : ''
  const v = { language: currentLanguage(), timezone: zone, cadence: 'weekly', day: 0, hour: 10, theme: 'open', avoid: [], relationship: rel, ...values }
  const e = (name) => errors.includes(name) && name
  if (!room.room) {
    return appLayout({
      title: t('project.new.title'), user, bodyClass: 'app',
      body: `<main class="app-main narrow-form"><p class="crumb"><a href="/app">${esc(t('app.title'))}</a></p><h1>${esc(t('project.new.title'))}</h1><p class="lead">${esc(room.reader ? t('app.reader') : t('project.error.limit'))}</p></main>`,
    })
  }
  const cadence = v.cadence || 'weekly'
  const wd = cadence === 'monthly' ? 0 : Number(v.day) || 0
  const md = cadence === 'monthly' ? Number(v.day) || 1 : 1
  const organizer = user?.name ? String(user.name).split(/\s+/)[0] : t('mail.someone')
  const firstErrorStep = ['name', 'relationship'].some(e) ? 1 : ['email', 'language', 'timezone'].some(e) ? 2 : ['cadence', 'day'].some(e) ? 3 : ['theme'].some(e) ? 4 : ['note'].some(e) ? 5 : 1
  const stepNav = (n) => `<div class="step-nav" hidden>${n > 1 ? `<button type="button" class="ui-btn ui-btn-quiet" data-back>${esc(t('setup.back'))}</button>` : '<span></span>'}${n < 5 ? `<button type="button" class="ui-btn ui-btn-primary" data-next>${esc(t('setup.next'))}</button>` : `<button class="ui-btn ui-btn-primary ui-btn-big">${icon('mail', 18)} ${esc(t('project.create'))}</button>`}</div>`
  const relChips = ['mother', 'father', 'grandmother', 'grandfather', 'aunt', 'uncle', 'friend'].map((r) => `<button type="button" class="ui-btn" data-fill="relationship" data-value="${esc(t(`setup.rel.${r}`))}">${esc(t(`setup.rel.${r}`))}</button>`).join('')
  const sample = (theme) => questionText(packIds(theme)[0], currentLanguage()) || ''
  return appLayout({
    title: t('project.new.title'), user, bodyClass: 'app', scripts: ['/setup.js'],
    body: `<main class="app-main">
<p class="crumb"><a href="/app">${esc(t('app.title'))}</a></p>
<div class="setup" data-setup data-first-step="${firstErrorStep}">
<div>
<div class="setup-head"><h1>${esc(t('project.new.title'))}</h1><p class="lead">${esc(t('project.new.lead'))}</p></div>
${noMail(mail)}
<ol class="progress" aria-label="${esc(t('setup.progress'))}" hidden>${[1, 2, 3, 4, 5].map((n) => `<li>${esc(t(`setup.step${n}.short`))}</li>`).join('')}</ol>
${errors.length ? `<p class="flash flash-error" role="alert">${esc(t(errors.includes('limit') ? 'project.error.limit' : 'project.error.check'))}</p>` : ''}
<form method="post" action="/app/projects" id="setup-form">
${csrf(user)}
<fieldset class="step" data-step="1">
  <legend><span class="step-title">${esc(t('setup.step1.title'))}</span><span class="step-sub">${esc(t('setup.step1.sub'))}</span></legend>
  <div class="stack">
  ${field('name', t('project.field.name'), `<input id="name" name="name" value="${esc(v.name || '')}" maxlength="60" required autocomplete="off" autocapitalize="words" placeholder="${esc(t('setup.name_placeholder'))}" data-bind="name">`, t('project.hint.name'), e('name'))}
  ${field('relationship', t('project.field.relationship'), `<input id="relationship" name="relationship" value="${esc(v.relationship || '')}" maxlength="40" autocomplete="off">`, t('project.hint.relationship'), e('relationship'))}
  <div class="row js-only" hidden>${relChips}</div>
  </div>
  ${stepNav(1)}
</fieldset>
<fieldset class="step" data-step="2">
  <legend><span class="step-title">${esc(t('setup.step2.title'))}</span><span class="step-sub">${esc(t('setup.step2.sub'))}</span></legend>
  <div class="stack">
  ${field('email', t('project.field.email'), `<input id="email" name="email" type="email" value="${esc(v.email || '')}" maxlength="254" required autocomplete="off" placeholder="name@example.com">`, t('project.hint.email'), e('email'))}
  <div class="two">
  ${field('language', t('project.field.language'), `<select id="language" name="language">${LANGS.map((c) => option(c, nativeName(c), c === v.language)).join('')}</select>`, t('project.hint.language'), e('language'))}
  ${field('timezone', t('project.field.timezone'), `<input id="timezone" name="timezone" list="zones" value="${esc(v.timezone || '')}" autocomplete="off" required data-detect-zone="${v.timezone && v.timezone !== 'UTC' ? '0' : '1'}"><datalist id="zones">${zones.map((z) => `<option value="${esc(z)}">`).join('')}</datalist>`, t('project.hint.timezone'), e('timezone'))}
  </div>
  </div>
  ${stepNav(2)}
</fieldset>
<fieldset class="step" data-step="3">
  <legend><span class="step-title">${esc(t('setup.step3.title'))}</span><span class="step-sub">${esc(t('setup.step3.sub'))}</span></legend>
  <div class="stack">
  <fieldset class="cards" aria-label="${esc(t('project.field.cadence'))}">${CADENCES.map((c) => optionCard({ name: 'cadence', value: c, checked: c === cadence, title: t(`cadence.${c}`), text: t(`setup.cadence.${c}`) })).join('')}</fieldset>
  <fieldset class="field" data-for-cadence="weekly biweekly"><legend>${esc(t('project.field.day'))}</legend><div class="chips">${Array.from({ length: 7 }, (_, i) => `<label class="option chip"><input type="radio" name="day" value="${i}"${wd === i ? ' checked' : ''}><span>${esc(weekday(i))}</span></label>`).join('')}</div></fieldset>
  <div class="two">
  <div data-for-cadence="monthly">${field('monthday', t('project.field.monthday'), `<select id="monthday" name="monthday">${Array.from({ length: 28 }, (_, i) => option(i + 1, String(i + 1), md === i + 1)).join('')}</select>`, t('project.hint.monthday'))}</div>
  ${field('hour', t('project.field.hour'), `<select id="hour" name="hour">${Array.from({ length: 16 }, (_, i) => i + 6).map((h) => option(h, hourLabel(h), Number(v.hour) === h)).join('')}</select>`, t('setup.hour_hint'))}
  </div>
  </div>
  ${stepNav(3)}
</fieldset>
<fieldset class="step" data-step="4">
  <legend><span class="step-title">${esc(t('setup.step4.title'))}</span><span class="step-sub">${esc(t('setup.step4.sub'))}</span></legend>
  <div class="stack">
  <fieldset class="cards" aria-label="${esc(t('project.field.theme'))}">${THEME_PACKS.map((p) => optionCard({ name: 'theme', value: p, checked: p === v.theme, title: t(`theme.${p}`), sample: sample(p) })).join('')}</fieldset>
  ${ai ? `<p class="field"><input type="hidden" name="adaptive_set" value="1"><label class="choice"><input type="checkbox" name="adaptive" value="1"${values.adaptive === 0 ? '' : ' checked'}> <span><strong>${esc(t('project.field.adaptive'))}</strong><br><span class="hint">${esc(t('project.hint.adaptive_new'))}</span></span></label></p>` : ''}
  ${field('avoid', t('project.field.avoid'), `<textarea id="avoid" name="avoid" rows="3" maxlength="700" placeholder="${esc(t('setup.avoid_placeholder'))}">${esc((v.avoid || []).join('\n'))}</textarea>`, t('project.hint.avoid'))}
  </div>
  ${stepNav(4)}
</fieldset>
<fieldset class="step" data-step="5">
  <legend><span class="step-title">${esc(t('setup.step5.title'))}</span><span class="step-sub">${esc(t('setup.step5.sub'))}</span></legend>
  <div class="stack">
  ${field('note', t('project.field.note'), `<textarea id="note" name="note" rows="5" maxlength="600" placeholder="${esc(t('setup.note_placeholder'))}" data-bind="note">${esc(v.note || '')}</textarea>`, t('project.hint.note'), e('note'))}
  </div>
  ${stepNav(5)}
</fieldset>
<p class="actions no-js-only"><button class="ui-btn ui-btn-primary ui-btn-big">${esc(t('project.create'))}</button> <a href="/app">${esc(t('common.cancel'))}</a></p>
</form>
</div>
<aside class="setup-preview" aria-label="${esc(t('setup.preview.label'))}">
  <p class="preview-label">${esc(t('setup.preview.label'))}</p>
  <div class="letter">
    <div class="letter-head"><span>${esc(t('setup.preview.from'))} <b>Heirloom</b></span><span>${esc(t('setup.preview.subject'))} <b>${esc(t('mail.welcome.subject', { organizer }))}</b></span></div>
    <p data-greeting data-template="${esc(greeting(currentLanguage(), '{name}'))}" data-fallback="${esc(t('setup.name_placeholder'))}">${esc(greeting(currentLanguage(), v.name || t('setup.name_placeholder')))}</p>
    <p>${esc(t('mail.welcome.intro', { organizer }))}</p>
    <div data-note-wrap${v.note ? '' : ' hidden'}><p class="quote" data-note>${esc(v.note || '')}</p><p><b>${esc(organizer)}</b></p></div>
    <span class="fake-btn">${esc(t('mail.welcome.open'))}</span>
    <p>${esc(t('mail.welcome.nothing'))}</p>
  </div>
  <div class="preview-next"><b>${esc(t('setup.preview.then'))}</b>${esc(t('setup.preview.then_text'))}</div>
</aside>
</div>
</main>`,
  })
}

// ---- one storyteller

function nextCard({ user, project: p, up, ai, canAdapt, count, left }) {
  if (p.status === 'awaiting') {
    return `<div class="waiting"><p class="next-question">${esc(t('project.waiting.title', { name: p.storyteller_name }))}</p><p>${esc(t('project.next.awaiting', { name: p.storyteller_name }))}</p>
<ol><li class="done">${esc(p.welcome_sent_at ? t('project.welcome.sent', { date: when(p.welcome_sent_at, p) }) : t('project.welcome.not_sent'))}</li><li>${esc(t('project.waiting.yes', { name: p.storyteller_name }))}</li><li>${esc(t('project.waiting.first'))}</li></ol></div>`
  }
  if (p.status === 'stopped') return `<p>${esc(p.paused_by === 'declined' ? t('project.next.declined', { name: p.storyteller_name }) : t('project.next.stopped', { name: p.storyteller_name }))}</p>`
  if (p.status === 'preserved') return `<p>${esc(t('project.next.preserved'))}</p>`
  if (p.status === 'paused') return `<p>${esc(p.paused_by === 'storyteller' ? t('project.next.paused_by_storyteller', { name: p.storyteller_name }) : t('project.next.paused'))}</p>`
  const regenerate = (label) => `<form method="post" action="/app/p/${esc(p.id)}/regenerate">${csrf(user)}<button class="ui-btn">${icon('sparkle', 16)} ${esc(label)}</button></form>`
  const aiButton = (label) => (canAdapt && count ? regenerate(label) : '')
  const left_ = ai && canAdapt && left !== null ? `<p class="meta">${esc(t('project.next.ai_left', { count: left }))}</p>` : ''
  if (up.later) return `<p class="next-question">${esc(t('project.next.later_title'))}</p><p>${esc(t('project.next.later', { name: p.storyteller_name }))}</p><p class="meta">${icon('clock', 15)} ${esc(t('project.next.when', { date: when(p.next_prompt_at, p) }))}</p><div class="row">${aiButton(t('project.next.preview'))}</div>${left_}${customForm({ user, project: p })}`
  const prompt = up.prompt
  if (!prompt) return ''
  const source = prompt.source === 'ai' ? t('project.next.source_ai', { name: p.storyteller_name }) : t(prompt.source === 'custom' ? 'project.next.source_custom' : 'project.next.source_bank')
  return `<p class="next-question">${esc(prompt.question)}</p>
<p class="meta">${icon('clock', 15)} ${esc(t('project.next.when', { date: when(p.next_prompt_at, p) }))} · ${esc(source)}</p>
${prompt.note ? `<p class="meta">${esc(t('project.next.note', { note: prompt.note }))}</p>` : ''}
<div class="row">
  <form method="post" action="/app/p/${esc(p.id)}/swap">${csrf(user)}<button class="ui-btn">${icon('swap', 16)} ${esc(t('project.next.swap'))}</button></form>
  ${aiButton(t('project.next.regenerate'))}
</div>
${left_}
${customForm({ user, project: p })}`
}

const customForm = ({ user, project: p }) => `<details><summary>${esc(t('project.next.custom'))}</summary><form method="post" action="/app/p/${esc(p.id)}/question" class="stack">
  ${csrf(user)}
  <p class="field"><label for="custom" class="sr">${esc(t('project.next.custom'))}</label><textarea id="custom" name="question" rows="2" maxlength="400" required placeholder="${esc(t('project.next.custom_placeholder'))}"></textarea><span class="hint">${esc(t('project.next.custom_hint', { name: p.storyteller_name }))}</span></p>
  <p><button class="ui-btn ui-btn-primary">${esc(t('project.next.custom_save'))}</button></p>
</form></details>`

function stateButton({ user, project: p }) {
  const post = (path, label, iconName) => `<form method="post" action="/app/p/${esc(p.id)}/${path}">${csrf(user)}<button class="ui-btn">${iconName ? `${icon(iconName, 16)} ` : ''}${esc(label)}</button></form>`
  if (p.status === 'awaiting' && p.welcome_count < 3) return post('welcome', t('project.welcome.resend'), 'mail')
  if (p.status === 'active') return post('pause', t('project.pause'), 'pause')
  if (p.status === 'paused' && p.paused_by === 'organizer') return post('resume', t('project.resume'), 'play')
  return ''
}

function settingsDialog({ user, project: p, ai = false }) {
  const v = { language: p.language, timezone: p.timezone, cadence: p.cadence, day: p.cadence_day, hour: p.cadence_hour, theme: p.theme_pack, avoid: JSON.parse(p.avoid_topics || '[]') }
  const notify = ['instant', 'weekly', 'off'].map((n) => `<label class="choice"><input type="radio" name="notify" value="${n}"${p.notify === n ? ' checked' : ''}> ${esc(t(`project.notify.${n}`))}</label>`).join('')
  return `<ui-dialog id="settings" heading="${esc(t('settings.heading', { name: p.storyteller_name }))}" size="wide">
<form id="settings-form" method="post" action="/app/p/${esc(p.id)}/settings" class="stack">
${csrf(user)}
${scheduleFields(v, [], 's-')}
${field('s-steering', t('project.field.steering'), `<textarea id="s-steering" name="steering" rows="3" maxlength="400">${esc(p.steering || '')}</textarea>`, t('project.hint.steering', { name: p.storyteller_name }))}
${ai ? `<p class="field"><input type="hidden" name="adaptive_set" value="1"><label class="choice"><input type="checkbox" name="adaptive" value="1"${p.adaptive ? ' checked' : ''}> ${esc(t('project.field.adaptive'))}</label><span class="hint">${esc(t('project.hint.adaptive', { name: p.storyteller_name }))}</span></p>` : ''}
<fieldset class="field"><legend>${esc(t('project.field.notify'))}</legend>${notify}</fieldset>
</form>
${p.status === 'preserved' ? '' : `<section class="memoriam">
  <h3>${esc(t('project.memoriam.title'))}</h3>
  <p>${esc(t('project.memoriam.text', { name: p.storyteller_name }))}</p>
  <p><a class="ui-btn" href="/app/p/${esc(p.id)}/memoriam">${esc(t('project.memoriam.link'))}</a></p>
</section>`}
<section class="danger">
  <h3>${esc(t('project.delete.title'))}</h3>
  <p>${esc(t('project.delete.text', { name: p.storyteller_name }))}</p>
  <form method="post" action="/app/p/${esc(p.id)}/delete" class="stack">${csrf(user)}
    <label class="choice"><input type="checkbox" name="confirm" value="yes" required> ${esc(t('project.delete.confirm'))}</label>
    <p><button class="ui-btn ui-btn-danger">${esc(t('project.delete.button'))}</button></p>
  </form>
</section>
<div data-ui-dialog-footer><button type="submit" form="settings-form" class="ui-btn ui-btn-primary">${esc(t('common.save'))}</button></div>
</ui-dialog>`
}

function storyItem(p, s) {
  const tags = []
  if (s.voices) tags.push(`<span class="tag">${icon('mic', 14)} ${esc(s.seconds ? clock(s.seconds) : t('story.tag.voice'))}</span>`)
  if (s.photos) tags.push(`<span class="tag">${icon('photo', 14)} ${esc(t('app.photos', { count: s.photos }))}</span>`)
  for (const x of [s.chapter, s.decade, s.place].filter(Boolean)) tags.push(`<span class="tag">${esc(x)}</span>`)
  const text = s.text_edited ?? s.text_original
  return `<li class="story-item"><a href="/app/p/${esc(p.id)}/s/${esc(s.id)}">
  <span class="story-date">${esc(when(s.created_at, p))}</span>
  ${s.question ? `<span class="story-q">${esc(s.question)}</span>` : ''}
  <span class="story-snippet">${esc(text ? excerpt(text, 320) : t('story.voice_only'))}</span>
  ${tags.length ? `<span class="story-tags">${tags.join('')}</span>` : ''}
</a></li>`
}

export function projectPage({ user, project: p, up, stories, flash = null, ai = false, canAdapt = false, left = null, mail = true, storageFull = false, nav = {}, suggestions = [] }) {
  const voices = stories.reduce((n, s) => n + (s.voices || 0), 0)
  const photos = stories.reduce((n, s) => n + (s.photos || 0), 0)
  const minutes = Math.round(stories.reduce((n, s) => n + (s.seconds || 0), 0) / 60)
  const live = ['active', 'paused', 'awaiting'].includes(p.status)
  const side = [
    nav.family ? `<div class="side-card"><h3>${icon('users', 18)} ${esc(t('project.side.family.title'))}</h3><p>${esc(t('project.side.family.text', { name: p.storyteller_name }))}</p><a class="ui-btn" href="/app/p/${esc(p.id)}/family">${esc(t('project.side.family.button'))}</a></div>` : '',
    nav.book ? `<div class="side-card"><h3>${icon('book', 18)} ${esc(t('project.side.book.title'))}</h3><p>${esc(stories.length ? t('project.side.book.text', { count: stories.length }) : t('project.side.book.empty'))}</p><a class="ui-btn" href="/app/p/${esc(p.id)}/book">${esc(t('project.side.book.button'))}</a></div>` : '',
    `<div class="side-card"><h3>${icon('shield', 18)} ${esc(t('project.side.keep.title'))}</h3><p>${esc(t('project.side.keep.text'))}</p><a class="ui-btn" href="/app/p/${esc(p.id)}/export">${esc(t('project.nav.export'))}</a></div>`,
  ].join('')
  const card = nextCard({ user, project: p, up, ai, canAdapt, count: stories.length, left })
  return appLayout({
    title: p.storyteller_name, user, bodyClass: 'app', settings: true,
    body: `<main class="app-main">
${projectHeader(p, { active: 'stories', nav, tools: live ? stateButton({ user, project: p }) : '' })}
${flashLine(flash)}
${live ? noMail(mail) : ''}
${storageFull ? `<p class="flash flash-error" role="status">${esc(t('project.storage_full'))}</p>` : ''}
<ul class="stats">
  <li><b>${stories.length}</b><span>${esc(t('project.stat.stories'))}</span></li>
  <li><b>${minutes || voices}</b><span>${esc(minutes ? t('project.stat.minutes') : t('project.stat.voices'))}</span></li>
  <li><b>${photos}</b><span>${esc(t('project.stat.photos'))}</span></li>
  <li><b>${esc(p.confirmed_at ? shortDate(p.confirmed_at, p) : '–')}</b><span>${esc(t('project.stat.since'))}</span></li>
</ul>
<div class="project-grid">
<div>
<section class="next-card" aria-labelledby="next-h">
<h2 id="next-h">${icon('mail', 16)} ${esc(t(p.status === 'awaiting' ? 'project.waiting.heading' : 'project.next.title'))}</h2>
${card}
</section>
${suggestions.length ? `<section class="card" aria-labelledby="sugg-h"><h2 id="sugg-h">${esc(t('project.suggestions.title'))}</h2><ul class="suggestions">${suggestions.map((x) => `<li class="suggestion"><p class="next-question">${esc(x.text)}</p><p class="meta">${esc(t('project.suggestions.from', { who: x.member_name }))}</p><div class="row"><form method="post" action="/app/p/${esc(p.id)}/family/suggestion">${csrf(user)}<input type="hidden" name="id" value="${esc(x.id)}"><input type="hidden" name="decision" value="approve"><button class="ui-btn ui-btn-primary">${esc(t('project.suggestions.approve'))}</button></form><form method="post" action="/app/p/${esc(p.id)}/family/suggestion">${csrf(user)}<input type="hidden" name="id" value="${esc(x.id)}"><input type="hidden" name="decision" value="decline"><button class="ui-btn">${esc(t('project.suggestions.decline'))}</button></form></div></li>`).join('')}</ul></section>` : ''}
<section aria-labelledby="stories-h">
<div class="section-title"><h2 id="stories-h">${esc(t('project.stories.title'))}</h2>${stories.length ? `<span class="meta">${esc(t('project.stories.newest'))}</span>` : ''}</div>
${stories.length ? `<ul class="story-list">\n${[...stories].reverse().map((s) => storyItem(p, s)).join('\n')}\n</ul>` : `<div class="empty-stories"><h3>${esc(t('project.stories.empty_title'))}</h3><p>${esc(t('project.stories.empty', { name: p.storyteller_name }))}</p></div>`}
</section>
</div>
<aside class="project-side">${side}</aside>
</div>
${settingsDialog({ user, project: p, ai })}
</main>`,
  })
}

// ---- one story

function diffHtml(parts, side) {
  return parts.filter((x) => x.kind === 'same' || x.kind === (side === 'a' ? 'removed' : 'added')).map((x) => (x.kind === 'same' ? esc(x.text) : `<mark class="${x.kind}">${esc(x.text)}</mark>`)).join('')
}
const paragraphs = (html) => `<div class="prose">${html}</div>`

export function storyPage({ user, project: p, story, prompt, flash = null, mediaHtml = '', tools = null, notes = [] }) {
  const edited = story.text_edited !== null && story.text_edited !== story.text_original
  const parts = edited ? wordDiff(story.text_original, story.text_edited) : null
  const original = esc(story.text_original)
  const comparison = edited
    ? `<section class="card"><h2>${esc(t('story.compare'))}</h2>
<div class="compare"><div><h3>${esc(t('story.original'))}</h3>${paragraphs(parts ? diffHtml(parts, 'a') : original)}</div><div><h3>${esc(t('story.edited'))}</h3>${paragraphs(parts ? diffHtml(parts, 'b') : esc(story.text_edited))}</div></div>
<form method="post" action="/app/p/${esc(p.id)}/s/${esc(story.id)}/restore">${csrf(user)}<button class="ui-btn">${esc(t('story.restore'))}</button></form></section>`
    : ''
  const current = story.text_edited ?? story.text_original
  const translation = story.translation
    ? `<section class="card"><h2>${esc(t('story.translation', { language: langName(story.translation_lang || 'en') }))}</h2>
<div class="compare"><div><h3>${esc(nativeName(p.language))}</h3>${paragraphs(esc(current))}</div><div><h3>${esc(nativeName(story.translation_lang || 'en'))}</h3>${paragraphs(esc(story.translation))}</div></div></section>`
    : ''
  // Tidy and translate, with the AI. `tools`: null (AI is off: nothing is shown) or { left, language }.
  const toolsHtml = tools
    ? `<div class="side-card"><h3>${icon('sparkle', 18)} ${esc(t('story.tools.title'))}</h3><p>${esc(t('story.tidy_hint'))}</p>
<div class="stack">
<form method="post" action="/app/p/${esc(p.id)}/s/${esc(story.id)}/tidy">${csrf(user)}<button class="ui-btn">${esc(t('story.tidy'))}</button></form>
<form method="post" action="/app/p/${esc(p.id)}/s/${esc(story.id)}/translate" class="row">${csrf(user)}<label class="sr" for="to">${esc(t('story.translate_to'))}</label><select id="to" name="to">${LANGS.map((c) => option(c, nativeName(c), c === tools.language)).join('')}</select><button class="ui-btn">${icon('globe', 16)} ${esc(t('story.translate'))}</button></form>
</div>${tools.left !== null ? `<p class="meta">${esc(t('project.next.ai_left', { count: tools.left }))}</p>` : ''}</div>`
    : ''
  const tags = [story.chapter, story.decade, story.place].filter(Boolean).map((x) => `<span class="tag">${esc(x)}</span>`).join('')
  return appLayout({
    title: prompt?.question ? excerpt(prompt.question, 60) : t('story.title'), user, bodyClass: 'app', scripts: mediaHtml ? ['/uploader.js'] : [],
    body: `<main class="app-main">
<p class="crumb"><a href="/app/p/${esc(p.id)}">${esc(p.storyteller_name)}</a></p>
${flashLine(flash)}
<div class="story-page">
<article>
  <span class="eyebrow">${esc(t('story.eyebrow', { name: p.storyteller_name }))}</span>
  <h1 class="story-question">${esc(prompt?.question || t('story.title'))}</h1>
  <div class="story-meta">${avatar(p.storyteller_name)}<span>${esc(t('story.told', { name: p.storyteller_name, date: when(story.created_at, p) }))}</span>${tags}</div>
  <div class="paper">${current ? paragraphs(esc(current)) : `<p class="meta">${esc(t('story.voice_only'))}</p>`}
  ${mediaHtml}</div>
  ${notes.length ? `<section class="card" aria-labelledby="fam-h"><h2 id="fam-h">${icon('heart', 18)} ${esc(t('story.family'))}</h2><ul class="notes">${notes.map((n) => `<li class="member"><span><strong>${esc(n.member_name)}</strong> ${n.kind === 'love' ? esc(t('story.love')) : esc(n.text)}</span>${n.kind === 'note' ? `<form method="post" action="/app/p/${esc(p.id)}/family/note">${csrf(user)}<input type="hidden" name="id" value="${esc(n.id)}"><button class="ui-btn">${esc(t('family.notes.remove'))}</button></form>` : ''}</li>`).join('')}</ul></section>` : ''}
  ${comparison}
  ${translation}
</article>
<aside class="story-side">
  ${toolsHtml}
  <div class="more">
  <details><summary>${esc(t('story.edit.title'))}</summary>
  <p class="hint">${esc(t('story.edit.hint'))}</p>
  <form method="post" action="/app/p/${esc(p.id)}/s/${esc(story.id)}" class="stack">
  ${csrf(user)}
  <p class="field"><label for="text">${esc(t('story.edit.label'))}</label><textarea id="text" name="text" rows="12" maxlength="10000">${esc(story.text_edited ?? story.text_original)}</textarea></p>
  ${field('chapter', t('story.chapter'), `<input id="chapter" name="chapter" value="${esc(story.chapter || '')}" maxlength="60">`)}
  ${field('decade', t('story.decade'), `<input id="decade" name="decade" value="${esc(story.decade || '')}" maxlength="20" placeholder="1970s">`)}
  ${field('place', t('story.place'), `<input id="place" name="place" value="${esc(story.place || '')}" maxlength="80">`)}
  <p><button class="ui-btn ui-btn-primary">${esc(t('story.save'))}</button></p>
  </form></details>
  <details><summary>${esc(t('story.delete.title'))}</summary>
  <form method="post" action="/app/p/${esc(p.id)}/s/${esc(story.id)}/delete" class="stack">
  ${csrf(user)}
  <label class="choice"><input type="checkbox" name="confirm" value="yes" required> ${esc(t('story.delete.confirm'))}</label>
  <p><button class="ui-btn ui-btn-danger">${esc(t('story.delete.button'))}</button></p>
  </form></details>
  </div>
</aside>
</div>
</main>`,
  })
}

export { FLASH, landingPath }
