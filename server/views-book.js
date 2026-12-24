// The organizer's Book Studio (/app/p/<id>/book), the print-ready book (/app/p/<id>/book/print, which the browser saves as a PDF), the
// export page, the In Memoriam confirmation and the one-page Preservation sheet. The book and the sheet are bare pages: paper
// first (public/book.css and one book-<size>.css that sets the page size), the browser's own print makes the PDF.
import { t, currentLanguage } from './i18n.js'
import { esc } from './html.js'
import { layout } from './views.js'
import { appLayout, csrf, field, projectHeader } from './views-app.js'
import { SIZES, LAYOUTS, THEMES } from './book.js'
import { dateText } from './emails.js'

const longDate = (ms, tz) => dateText(ms, currentLanguage(), tz || 'UTC', { day: 'numeric', month: 'long', year: 'numeric' })
const paragraphs = (text) => String(text || '').split(/\n{2,}/).filter((x) => x.trim()).map((x) => `<p>${esc(x).replace(/\n/g, '<br>')}</p>`).join('')
const option = (value, label, selected) => `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`

export function bookStudioPage({ user, project: p, s, chapters, covers, flash = null, storyCount = 0, nav = { family: true, book: true } }) {
  const chapterList = chapters.length
    ? `<ol class="chapter-order">${chapters.map((name, i) => `<li><span>${esc(name)}</span><span class="row">
${i > 0 ? `<form method="post" action="/app/p/${esc(p.id)}/book/chapter">${csrf(user)}<input type="hidden" name="name" value="${esc(name)}"><input type="hidden" name="dir" value="up"><button class="ui-btn" aria-label="${esc(t('book.up'))}">↑</button></form>` : ''}
${i < chapters.length - 1 ? `<form method="post" action="/app/p/${esc(p.id)}/book/chapter">${csrf(user)}<input type="hidden" name="name" value="${esc(name)}"><input type="hidden" name="dir" value="down"><button class="ui-btn" aria-label="${esc(t('book.down'))}">↓</button></form>` : ''}</span></li>`).join('')}</ol>`
    : `<p class="hint">${esc(t('book.chapters_none'))}</p>`
  return appLayout({
    title: t('book.title'), user, bodyClass: 'app',
    body: `<main class="app-main">
${projectHeader(p, { active: 'book', nav })}
<p class="lead section-lead">${esc(t('book.lead', { name: p.storyteller_name }))}</p>
${flash ? `<p class="flash" role="status">${esc(t(`flash.${flash}`))}</p>` : ''}
${storyCount ? '' : `<p class="empty">${esc(t('book.print.empty'))}</p>`}
<form method="post" action="/app/p/${esc(p.id)}/book" class="stack card">
${csrf(user)}
${field('b-title', t('book.title_field'), `<input id="b-title" name="title" maxlength="80" value="${esc(s.title)}" placeholder="${esc(t('book.default_title', { name: p.storyteller_name }))}">`)}
${field('b-subtitle', t('book.subtitle_field'), `<input id="b-subtitle" name="subtitle" maxlength="80" value="${esc(s.subtitle)}">`)}
<p class="field"><label class="choice"><input type="checkbox" name="photos" value="1"${s.photos ? ' checked' : ''}> ${esc(t('book.photos'))}</label></p>
<fieldset class="field studio-options"><legend>${esc(t('book.studio'))}</legend>
${field('b-theme', t('book.theme'), `<select id="b-theme" name="theme">${THEMES.map((x) => option(x, t(`book.theme.${x}`), x === s.theme)).join('')}</select>`)}
${field('b-cover', t('book.cover'), `<select id="b-cover" name="cover">${option('', t('book.cover_none'), !s.cover_media)}${covers.map((m, i) => option(m.id, t('book.cover_photo', { n: i + 1 }), m.id === s.cover_media)).join('')}</select>`)}
${field('b-dedication', t('book.dedication'), `<textarea id="b-dedication" name="dedication" rows="3" maxlength="600">${esc(s.dedication)}</textarea>`, t('book.dedication_hint'))}
${field('b-size', t('book.size'), `<select id="b-size" name="size">${SIZES.map((x) => option(x, t(`book.size.${x}`), x === s.size)).join('')}</select>`)}
${field('b-layout', t('book.layout'), `<select id="b-layout" name="layout">${LAYOUTS.map((x) => option(x, t(`book.layout.${x}`), x === s.layout)).join('')}</select>`)}
<p class="field"><label class="choice"><input type="checkbox" name="qr" value="1"${s.qr ? ' checked' : ''}> ${esc(t('book.qr'))}</label><span class="hint">${esc(t('book.qr_hint'))}</span></p>
</fieldset>
<p class="hint">${esc(t('book.qr_warning'))}</p>
<p class="actions"><button class="ui-btn ui-btn-primary">${esc(t('book.save'))}</button> ${storyCount ? `<a class="ui-btn" href="/app/p/${esc(p.id)}/book/print">${esc(t('book.preview'))}</a>` : ''}</p>
</form>
<section class="card" aria-labelledby="chapters-h"><h2 id="chapters-h">${esc(t('book.chapters'))}</h2><p class="hint">${esc(t('book.chapters_hint'))}</p>${chapterList}</section>
<section class="card danger" aria-labelledby="renew-h"><h2 id="renew-h">${esc(t('book.qr_renew'))}</h2><p>${esc(t('book.qr_renew_hint'))}</p>
<form method="post" action="/app/p/${esc(p.id)}/book/qr-renew" class="stack">${csrf(user)}<label class="choice"><input type="checkbox" name="confirm" value="yes" required> ${esc(t('book.qr_renew_confirm'))}</label><p><button class="ui-btn ui-btn-danger">${esc(t('book.qr_renew_button'))}</button></p></form></section>
<p class="meta">${esc(t('book.export_link'))} <a href="/app/p/${esc(p.id)}/export">${esc(t('project.nav.export'))}</a></p>
</main>`,
  })
}

/** The book itself: sheets of paper on screen, pages when printed. `model`: server/book.js model(). */
export function bookPrintPage({ project: p, model, title }) {
  const s = model.settings
  const headline = title || t('book.default_title', { name: p.storyteller_name })
  const story = (st) => `<article class="b-story">
<h3>${esc(st.question || t('reader.untitled'))}</h3>
<p class="b-meta">${esc(longDate(st.date, p.timezone))}${st.place ? ` · ${esc(st.place)}` : ''}${st.decade ? ` · ${esc(st.decade)}` : ''}</p>
<div class="b-text">${paragraphs(st.text)}</div>
${st.photos.length ? `<div class="b-photos b-photos-${Math.min(st.photos.length, 3)}">${st.photos.map((ph) => `<figure><img src="${esc(ph.src)}" alt=""></figure>`).join('')}</div>` : ''}
${st.audio?.qr ? `<div class="b-voice">${st.audio.qr}<p>${esc(t('book.print.scan'))}${st.audio.seconds ? ` (${Math.floor(st.audio.seconds / 60)}:${String(st.audio.seconds % 60).padStart(2, '0')})` : ''}</p></div>` : ''}
</article>`
  const groups = model.groups.map((g) => `<section class="b-chapter">${g.name ? `<h2 class="b-chapter-title">${esc(g.name)}</h2>` : ''}${g.stories.map(story).join('\n')}</section>`).join('\n')
  return layout({
    title: headline, bare: true, bodyClass: `book-doc book-${s.layout}`, scripts: ['/book.js'], styles: ['/book.css', `/book-${s.size}.css`],
    body: `<div class="book-bar"><a href="/app/p/${esc(p.id)}/book">${esc(t('book.print.back'))}</a><p class="hint">${esc(t('book.print.hint'))}</p><button type="button" class="ui-btn ui-btn-primary" data-book-print data-t-loading="${esc(t('book.print.loading'))}">${esc(t('book.print.save'))}</button></div>
<main class="book">
<section class="b-cover b-theme-${esc(s.theme)}">${model.cover ? `<img class="b-cover-img" src="${esc(model.cover.src)}" alt="">` : ''}<h1>${esc(headline)}</h1>${s.subtitle ? `<p class="b-subtitle">${esc(s.subtitle)}</p>` : ''}<p class="b-by">${esc(p.storyteller_name)}</p></section>
${s.dedication ? `<section class="b-dedication">${paragraphs(s.dedication)}</section>` : ''}
${model.storyCount ? groups : `<p class="b-empty">${esc(t('book.print.empty'))}</p>`}
</main>`,
  })
}

export function exportPage({ user, project: p, files, flash = null, nav = { family: true, book: true } }) {
  const rows = files.map((f) => `<li class="member"><span>${esc(f.name)} <span class="meta">${esc(f.media.kind === 'audio' ? t('media.listen') : '')}</span></span><a class="ui-btn" href="/app/p/${esc(p.id)}/media/${esc(f.media.id)}">${esc(t('export.download'))}</a></li>`).join('\n')
  return appLayout({
    title: t('export.title', { name: p.storyteller_name }), user, bodyClass: 'app',
    body: `<main class="app-main">
${projectHeader(p, { active: 'export', nav })}
<p class="lead section-lead">${esc(t('export.lead'))}</p>
${flash ? `<p class="flash" role="status">${esc(t(`flash.${flash}`))}</p>` : ''}
<section class="card"><p><a class="ui-btn ui-btn-primary" href="/app/p/${esc(p.id)}/export.json" download>${esc(t('export.json'))}</a></p><p class="hint">${esc(t('export.json_hint'))}</p>
<p><a class="ui-btn" href="/app/p/${esc(p.id)}/export.md" download>${esc(t('export.md'))}</a></p><p class="hint">${esc(t('export.md_hint'))}</p></section>
<section class="card" aria-labelledby="files-h"><h2 id="files-h">${esc(t('export.files'))}</h2><p class="hint">${esc(t('export.files_hint'))}</p>
${files.length ? `<ul class="members">\n${rows}\n</ul>` : `<p class="empty">${esc(t('export.no_files'))}</p>`}</section>
<p class="meta"><a href="/app/p/${esc(p.id)}/preservation">${esc(t('project.nav.preservation'))}</a> · <a href="/app/p/${esc(p.id)}/book">${esc(t('project.nav.book'))}</a></p>
</main>`,
  })
}

export function memoriamPage({ user, project: p }) {
  const name = p.storyteller_name
  return appLayout({
    title: t('memoriam.title', { name }), user, bodyClass: 'app',
    body: `<main class="app-main narrow-form">
<p class="crumb"><a href="/app/p/${esc(p.id)}">${esc(name)}</a></p>
<h1>${esc(t('memoriam.title', { name }))}</h1>
<p class="lead">${esc(t('memoriam.lead', { name }))}</p>
<ul class="plain-list"><li>${esc(t('memoriam.stop', { name }))}</li><li>${esc(t('memoriam.kept'))}</li><li>${esc(t('memoriam.links'))}</li><li>${esc(t('memoriam.final'))}</li></ul>
<form method="post" action="/app/p/${esc(p.id)}/memoriam" class="stack">${csrf(user)}
<label class="choice"><input type="checkbox" name="confirm" value="yes" required> ${esc(t('memoriam.confirm', { name }))}</label>
<p class="actions"><button class="ui-btn ui-btn-primary">${esc(t('memoriam.button'))}</button> <a href="/app/p/${esc(p.id)}">${esc(t('memoriam.cancel'))}</a></p></form>
</main>`,
  })
}

/** One page to keep, with the important papers: what is kept, where it lives, how to get a copy. No story text. */
export function preservationPage({ project: p, facts, organizer, origin, familyUrl, today }) {
  return layout({
    title: t('kit.title', { name: p.storyteller_name }), bare: true, bodyClass: 'book-doc kit', styles: ['/book.css', '/book-a4.css'], scripts: ['/book.js'],
    body: `<div class="book-bar"><a href="/app/p/${esc(p.id)}/export">${esc(t('kit.back'))}</a><button type="button" class="ui-btn ui-btn-primary" data-book-print>${esc(t('kit.print'))}</button></div>
<main class="book kit-page">
<h1>${esc(t('kit.title', { name: p.storyteller_name }))}</h1>
<p class="lead">${esc(t('kit.lead'))}</p>
<h2>${esc(t('kit.what'))}</h2>
<p>${esc(t('kit.counts', { stories: facts.stories, voice: facts.voice, photos: facts.photos }))}</p>
${facts.first ? `<p>${esc(t('kit.dates', { first: longDate(facts.first, p.timezone), last: longDate(facts.last, p.timezone) }))}</p>` : ''}
${p.memoriam_at ? `<p>${esc(t('kit.memoriam', { date: longDate(p.memoriam_at, p.timezone) }))}</p>` : ''}
<h2>${esc(t('kit.where'))}</h2>
<p>${esc(t('kit.where_text', { url: `${origin}/app`, organizer }))}</p>
<p>${familyUrl ? esc(t('kit.family_link', { link: familyUrl })) : esc(t('kit.family_off'))}</p>
<p>${esc(t('kit.qr'))}</p>
<h2>${esc(t('kit.keep'))}</h2>
<p>${esc(t('kit.keep_text'))}</p>
<p class="meta">${esc(t('kit.date', { date: today }))}</p>
</main>`,
  })
}
