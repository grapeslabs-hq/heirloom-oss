// The organizer's Family Circle page (/app/p/<id>/family): the read link, the invited family, the suggested questions. Plain
// forms that post and redirect (public/copy.js only copies the link).
import { t } from './i18n.js'
import { esc } from './html.js'
import { appLayout, csrf, field, projectHeader } from './views-app.js'

export function familyPage({ user, project: p, state, origin, members, suggestions, pendingNotes = [], flash = null, mail = true, nav = { family: true, book: true } }) {
  const post = (action, fields, label, cls = 'ui-btn') => `<form method="post" action="/app/p/${esc(p.id)}/family/${action}" class="row">${csrf(user)}${fields}<button class="${cls}">${esc(label)}</button></form>`
  const link = state.on
    ? `<p>${esc(t('family.link.text', { name: p.storyteller_name }))}</p>
<p class="copy-row"><label class="sr" for="read-link">${esc(t('family.link.label'))}</label><input id="read-link" class="copy-input" readonly value="${esc(origin + state.path)}" data-copy-source><button type="button" class="ui-btn" data-copy data-t-done="${esc(t('family.link.copied'))}">${esc(t('family.link.copy'))}</button></p>
<div class="row">${post('link', '<input type="hidden" name="mode" value="rotate">', t('family.link.rotate'))}${post('link', '<input type="hidden" name="mode" value="off">', t('family.link.revoke'))}</div>
<p class="hint">${esc(t('family.link.rotate_hint'))}</p>`
    : `<p>${esc(t('family.link.off'))}</p>${post('link', '<input type="hidden" name="mode" value="on">', t('family.link.create'), 'ui-btn ui-btn-primary')}`
  const memberRows = members.map((m) => `<li class="member"><span><strong>${esc(m.name)}</strong> <span class="meta">${esc(m.email)}</span></span><span class="pill ${m.accepted_at ? 'pill-on' : 'pill-wait'}">${esc(t(m.accepted_at ? 'family.members.joined' : 'family.members.invited'))}</span>${post('remove', `<input type="hidden" name="member" value="${esc(m.id)}">`, t('family.members.remove'))}</li>`).join('\n')
  // An invitation is an email: without a mail server there is nothing to fill in.
  const invite = mail
    ? `<form method="post" action="/app/p/${esc(p.id)}/family/invite" class="stack">${csrf(user)}
${field('m-name', t('family.members.name'), '<input id="m-name" name="name" maxlength="60" required autocomplete="off">')}
${field('m-email', t('family.members.email'), '<input id="m-email" name="email" type="email" maxlength="254" required autocomplete="off">')}
<p><button class="ui-btn ui-btn-primary">${esc(t('family.members.invite'))}</button></p></form>`
    : `<p class="hint">${esc(t('family.members.no_mail'))}</p>`
  const suggestionsOn = `<form method="post" action="/app/p/${esc(p.id)}/family/suggestions" class="stack">${csrf(user)}<input type="hidden" name="set" value="1"><label class="choice"><input type="checkbox" name="on" value="1"${p.suggestions_on ? ' checked' : ''}> ${esc(t('family.suggestions.on'))}</label><p><button class="ui-btn">${esc(t('common.save'))}</button></p></form>`
  const inbox = suggestions.length ? `<ul class="suggestions">${suggestions.map((s) => `<li class="suggestion"><p class="next-question">${esc(s.text)}</p><p class="meta">${esc(t('project.suggestions.from', { who: s.member_name }))}</p><div class="row">${post('suggestion', `<input type="hidden" name="id" value="${esc(s.id)}"><input type="hidden" name="decision" value="approve">`, t('project.suggestions.approve'), 'ui-btn ui-btn-primary')}${post('suggestion', `<input type="hidden" name="id" value="${esc(s.id)}"><input type="hidden" name="decision" value="decline">`, t('project.suggestions.decline'))}</div></li>`).join('')}</ul>` : ''
  const notes = pendingNotes.length ? `<section aria-labelledby="notes-h"><h2 id="notes-h">${esc(t('family.notes.title'))}</h2><ul class="notes">${pendingNotes.map((n) => `<li class="member"><span><strong>${esc(n.member_name)}</strong> ${esc(n.text)}</span>${post('note', `<input type="hidden" name="id" value="${esc(n.id)}">`, t('family.notes.remove'))}</li>`).join('')}</ul></section>` : ''
  return appLayout({
    title: t('family.title'), user, bodyClass: 'app', scripts: ['/copy.js'],
    body: `<main class="app-main">
${projectHeader(p, { active: 'family', nav })}
<p class="lead section-lead">${esc(t('family.lead', { name: p.storyteller_name }))}</p>
${flash ? `<p class="flash" role="status">${esc(t(`flash.${flash}`))}</p>` : ''}
<section class="card" aria-labelledby="link-h"><h2 id="link-h">${esc(t('family.link.title'))}</h2>
${link}</section>
<section class="card" aria-labelledby="members-h"><h2 id="members-h">${esc(t('family.members.title'))}</h2>
<p>${esc(t('family.members.text'))}</p>
${members.length ? `<ul class="members">\n${memberRows}\n</ul>` : `<p class="empty">${esc(t('family.members.empty'))}</p>`}
${invite}</section>
<section class="card" aria-labelledby="sugg-h"><h2 id="sugg-h">${esc(t('family.suggestions.title'))}</h2>
<p>${esc(t('family.suggestions.text', { name: p.storyteller_name }))}</p>
${suggestionsOn}
${inbox}</section>
${notes}
</main>`,
  })
}

/** The list of projects shared with the person, for /app. */
export function sharedList(projects) {
  if (!projects.length) return ''
  return `<section aria-labelledby="shared-h"><h2 id="shared-h">${esc(t('app.shared'))}</h2><p class="meta">${esc(t('app.shared_text'))}</p><ul class="project-list">${projects.map((p) => `<li class="project-card"><a class="project-link" href="/app/shared/${esc(p.id)}"><span class="project-name">${esc(p.storyteller_name)}</span>${p.relationship ? `<span class="project-rel">${esc(p.relationship)}</span>` : ''}</a><span class="project-meta">${esc(t('app.stories', { count: p.story_count }))}</span></li>`).join('')}</ul></section>`
}
