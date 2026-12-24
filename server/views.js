// HTML pages, rendered on the server in the request's language (server/i18n.js, t()). The landing page is the public
// page (one address per language, readable without JavaScript); /app is the signed-in part. No page is indexed: this is a
// private server. The account pages are in server/views-auth.js.
import { t, currentLanguage, dirOf, landingPath, CODES } from './i18n.js'
import { esc, rich } from './html.js'
import { icon } from './icons.js'
import { questionText } from './questions.js'

export { esc }

const FOOTER_LANGUAGES = CODES.join(' ')

/** The sign-in link: back to `next` afterwards, in this page's language. `page`: '/signin' or '/signup'. */
export function signInHref(next = '/app', page = '/signin') {
  const q = new URLSearchParams()
  if (next && next !== '/') q.set('next', next)
  q.set('lang', currentLanguage())
  return `${page}?${q}`
}

/** The address of the landing page that is always shown: /about, /<code>/about. */
export const aboutPath = (lang) => `${landingPath(lang)}about`

// Heirloom's own mark (public/favicon.svg): a speech bubble with voice bars.
const LOGO = '<img src="/favicon.svg" alt="" width="28" height="28">'
const brand = (href, attrs = '') => `<a${attrs} class="brand" href="${esc(href)}">${LOGO}<span>${esc(t('app.name'))}</span></a>`

/** The account attributes of <ui-account-menu>, and of the landing page's <ui-topbar>, which hands them to its own. */
const accountAttrs = (user) => ` account-href="${esc(user.account || '')}" account-name="${esc(user.name || user.username || '')}" signout-href="/logout" signout-method="post" signout-csrf="${esc(user.csrf)}"`

/** The landing page's sections, in page order: [id, label key]. The top bar links them in the same order. */
const SECTIONS = [['features', 'landing.nav.features'], ['how', 'landing.nav.how'], ['storytellers', 'landing.nav.storytellers'], ['data', 'landing.nav.data'], ['faq', 'landing.nav.faq']]

function landingTopbar({ user }) {
  const links = SECTIONS.map(([id, key]) => `<a href="#${id}">${esc(t(key))}</a>`).join(' ')
  return `<header class="top landing-top">
  <ui-topbar${user ? accountAttrs(user) : ''}>
    ${brand(landingPath(currentLanguage()), ' data-tpb="brand"')}
    <nav data-tpb="sections" aria-label="${esc(t('app.name'))}">${links}</nav>
  </ui-topbar>
</header>`
}

/**
 * The foot of a signed-in page: About, Settings, the User guide and the theme in one block above the page footer.
 * Heirloom's Settings dialog is one storyteller's, so only that page has the whole <ui-sidebar-foot>; any other page has
 * no Settings to open, so it gets About and the User guide alone (the foot cannot hide Settings). The page's own script
 * (public/foot.js) answers the theme button.
 */
function pageFoot({ user, settings, lang }) {
  if (settings) {
    return `<div class="app-foot"><ui-sidebar-foot about-href="${esc(aboutPath(lang))}" settings-for="settings" theme="${user.theme === 'light' || user.theme === 'dark' ? user.theme : 'system'}" effective="${user.theme === 'dark' ? 'dark' : 'light'}"></ui-sidebar-foot></div>`
  }
  return `<div class="app-foot"><div class="app-foot-lite"><a class="foot-about" href="${esc(aboutPath(lang))}">${icon('info', 14)} ${esc(t('foot.about'))}</a><ui-guide launcher compact></ui-guide></div></div>`
}

/**
 * The page around `body`. `title`: the page's own words; the <title> is "<title> · Heirloom", or `fullTitle`. `landing`:
 * the landing page (its top bar with the section links, a description). `user`: the signed-in person (name, csrf, theme,
 * account); their theme is rendered here as html[data-ui-theme], so light or dark shows without a flash. `guest`: a page
 * for someone without an account. `bare`: a print page. `settings`: the page has Settings and the whole foot. `guide`: the
 * page shows the User guide itself. `error`: 404 or 500 (public/ui/error.*).
 */
export function layout({ title, fullTitle: given = null, body, user = null, landing = false, bodyClass = '', error = null, guest = false, bare = false, settings = false, guide = false, scripts: more = [], styles: moreStyles = [] }) {
  const lang = currentLanguage()
  const fullTitle = given || t('common.page_title', { title })
  const head = [
    ...(landing ? [`<meta name="description" content="${esc(t('landing.description'))}">`] : []),
    '<meta name="robots" content="noindex, nofollow">',
    ...(guest ? ['<meta name="referrer" content="same-origin">'] : []),
  ].join('\n')
  const account = !guest && !bare && Boolean(user || landing)
  const signedIn = Boolean(user && account && !landing)
  // The foot (and the User guide's dialog it opens) is on every signed-in page but /guide itself and an error page.
  const foot = signedIn && !guide && !error
  const ui = (name) => `/ui/${name}`
  const styles = [...(error ? [ui('error.css')] : []), ...(landing ? [ui('topbar.css'), ui('landing.css')] : []), ...(account ? [ui('account-menu.css')] : []), ...(settings || foot ? [ui('dialog.css')] : []), ...(settings ? [ui('settings.css'), ui('sidebar-foot.css')] : []), ...(foot || guide ? [ui('guide.css')] : []), ui('footer.css'), '/heirloom.css', ...moreStyles]
  const scripts = [...(error ? [ui('error.js')] : []), ...(account ? [ui('account-menu.js')] : []), ...(landing ? [ui('topbar.js')] : []), ui('footer.js'), ...(settings || foot ? [ui('dialog.js')] : []), ...(settings ? [ui('settings.js')] : []), ...(foot || guide ? [ui('guide.js')] : []), ...(settings ? [ui('sidebar-foot.js'), '/foot.js'] : []), ...(foot || guide ? ['/guide.js'] : []), ...more]
  const header = bare
    ? ''
    : guest
      ? `<header class="top guest-top"><span class="brand">${LOGO}<span>${esc(t('app.name'))}</span></span></header>`
      : landing
        ? landingTopbar({ user })
        : `<header class="top">
  ${brand(user ? '/app' : landingPath(lang))}
  ${user ? `<div class="who"><ui-account-menu${accountAttrs(user)}></ui-account-menu></div>` : ''}
</header>`
  return `<!doctype html>
<html lang="${lang}" dir="${dirOf(lang)}"${user?.theme ? ` data-ui-theme="${esc(user.theme)}"` : ''}${error ? ` data-ui-error="${error}" data-app="${esc(t('app.name'))}"` : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(fullTitle)}</title>
${head}
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#121212">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
${styles.map((href) => `<link rel="stylesheet" href="${href}">`).join('\n')}
${scripts.map((src) => `<script src="${src}" defer></script>`).join('\n')}
${guest || bare ? '' : '<script type="module" src="/lang.js"></script>'}
<script src="/tz.js" defer></script>
${user ? `<meta name="heirloom-csrf" content="${esc(user.csrf)}">\n` : ''}</head>
<body class="${esc(bodyClass)}">
${header}
${body}
${foot ? pageFoot({ user, settings, lang }) : ''}
${bare ? '' : `<ui-footer${guest ? '' : ` languages="${FOOTER_LANGUAGES}"${landing ? ' language-path' : ''}`}></ui-footer>`}
</body>
</html>
`
}

// ---- the landing page

/**
 * The pictures are real screens of the app (with an invented family, light and dark), in public/screens/ as WebP:
 * name, width, height. The dark one follows the reader's system setting.
 */
const SHOTS = {
  app: [1920, 1230], 'phone-question': [780, 1520], 'phone-welcome': [780, 1520], story: [1680, 960],
  steer: [1200, 533], family: [1224, 1140], setup: [1728, 1140], book: [839, 1500],
}
function shot(name, alt, { eager = false, dark = true } = {}) {
  const [w, h] = SHOTS[name]
  return `<picture>${dark ? `<source srcset="/screens/${name}-dark.webp" media="(prefers-color-scheme: dark)">` : ''}<img src="/screens/${name}.webp" width="${w}" height="${h}" alt="${esc(alt)}" ${eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"'} decoding="async"></picture>`
}

/** The things Heirloom does, each with a real screen: [id, picture, its shape, the setting it needs]. */
const SHOWCASE = [['question', 'phone-question', 'phone'], ['answer', 'story', 'wide', 'files'], ['steer', 'steer', 'wide', 'ai'], ['family', 'family', 'wide', 'family'], ['book', 'book', 'tall', 'book']]
/** A few questions of the bank, in the page's language, to show the kind of thing that is asked. */
const WALL = ['c12', 'f03', 'r13', 'w08', 'f16', 'c10', 'r03', 'f11', 'w14']
const PACK = { c: 'childhood', f: 'family', w: 'work', r: 'recipes' }
const DETAILS = [['languages', 'globe'], ['tools', 'sparkle', 'ai'], ['pause', 'pause'], ['reminder', 'clock'], ['large', 'pen'], ['export', 'download']]
const STORY_POINTS = [['link'], ['text'], ['speak', 'files'], ['calm']]
const DATA_CARDS = [['private', 'lock'], ['kept', 'shield'], ['yours', 'download']]
const FAQ = [['account'], ['voice', 'files'], ['channels'], ['languages'], ['who'], ['stop']]

/**
 * The landing page's card (public/ui/landing.css, `.ui-card`). Signed out: sign in, and creating an account while this
 * server takes new ones. Signed in (`user`, on /about): a link to the app.
 */
function card({ user, canSignUp }) {
  if (user) {
    return `<div class="ui-card">
    <h2 class="ui-card-title">${esc(t('signin.card.title'))}</h2>
    <p class="ui-card-text">${esc(t('landing.enter.text'))}</p>
    <a class="ui-btn ui-btn-primary ui-card-enter" href="/app">${esc(t('landing.enter.button'))}</a>
  </div>`
  }
  return `<div class="ui-card">
    <h2 class="ui-card-title">${esc(t('signin.card.title'))}</h2>
    <p class="ui-card-text">${rich(t('signin.card.intro'))}</p>
    <a class="ui-btn ui-btn-primary" href="${esc(signInHref('/app'))}" rel="nofollow">${esc(t('auth.signin.button'))}</a>
    ${canSignUp ? `<p class="ui-card-alt">${esc(t('signin.card.new'))} <a href="${esc(signInHref('/app', '/signup'))}" rel="nofollow">${esc(t('signin.card.create'))}</a></p>` : `<p class="ui-card-text ui-card-small">${esc(t('auth.signup.closed_card'))}</p>`}
  </div>`
}

/**
 * The landing page: `/` (English) and `/<code>/` for people who are signed out, and `/about`, `/<code>/about` for anyone.
 * `ai`, `files`, `family`, `book`: what this server has turned on; the page says nothing about the rest. It works without
 * JavaScript.
 */
export function landingPage({ user = null, ai = false, files = false, family = false, book = false, canSignUp = false }) {
  const lang = currentLanguage()
  const on = { ai, files, family, book }
  const has = (needs) => !needs || on[needs]
  const showcase = SHOWCASE.filter(([, , , needs]) => has(needs)).map(([id, pic, shape], i) => `<article class="showcase showcase-${id} ${shape}">
      <div class="showcase-text"><span class="num">${i + 1} · ${esc(t(`landing.show.${id}.label`))}</span><h3>${esc(t(`landing.show.${id}.title`))}</h3><p>${esc(t(`landing.show.${id}.text`))}</p>
        <ul>${[1, 2, 3].filter((n) => !(id === 'answer' && n === 3 && !ai)).map((n) => `<li>${esc(t(`landing.show.${id}.point${n}`))}</li>`).join('')}</ul></div>
      <figure class="${shape === 'phone' ? 'phone' : `shot-${id}`}">${shot(pic, t(`landing.show.${id}.alt`), { dark: pic !== 'book' })}</figure>
    </article>`).join('\n    ')
  const wall = WALL.map((id) => `<li><b>${esc(t(`theme.${PACK[id[0]]}`))}</b>${esc(questionText(id, lang))}</li>`).join('')
  const details = DETAILS.filter(([, , needs]) => has(needs)).map(([k, ico]) => `<li><span class="ico">${icon(ico, 20)}</span><h3>${esc(t(`landing.details.${k}.title`))}</h3><p>${esc(t(`landing.details.${k}.text`))}</p></li>`).join('\n      ')
  const steps = [1, 2, 3, 4].map((n) => `<li><h3>${esc(t(`landing.how.step${n}.title`))}</h3><p>${esc(t(`landing.how.step${n}.text`))}</p></li>`).join('\n      ')
  const points = STORY_POINTS.filter(([, needs]) => has(needs)).map(([k]) => `<li><h3>${esc(t(`landing.storytellers.${k}.title`))}</h3><p>${esc(t(`landing.storytellers.${k}.text`))}</p></li>`).join('\n      ')
  const cards = DATA_CARDS.map(([k, ico]) => `<li class="data-card"><span class="ico">${icon(ico, 20)}</span><h3>${esc(t(`landing.data.${k}.title`))}</h3><p>${esc(t(`landing.data.${k}.text`))}${k === 'kept' && ai ? ` ${esc(t('landing.data.kept.ai'))}` : ''}</p></li>`).join('\n      ')
  const faq = FAQ.filter(([, needs]) => has(needs)).map(([k]) => `<details><summary>${esc(t(`landing.faq.${k}.q`))}</summary><p>${esc(t(`landing.faq.${k}.a`))}</p></details>`).join('\n      ')
  return layout({
    title: t('landing.title'),
    landing: true,
    user,
    bodyClass: 'landing',
    body: `<main class="ui-landing">
<section class="ui-landing-hero hero">
  <p class="eyebrow">${esc(t('landing.hero.eyebrow'))}</p>
  <h1>${esc(t('landing.hero.title'))} <em>${esc(t('landing.hero.accent'))}</em></h1>
  <p class="lead">${esc(t(files ? 'landing.hero.lead' : 'landing.hero.lead_nofiles'))}</p>
  <ul class="hero-points"><li>${esc(t('landing.hero.point1'))}</li><li>${esc(t('landing.hero.point2'))}</li><li>${esc(t('landing.hero.point3'))}</li></ul>
  <div class="hero-stage">
    <figure class="shot-main">${shot('app', t('landing.hero.alt'), { eager: true })}</figure>
    <figure class="shot-phone">${shot('phone-question', t('landing.hero.phone_alt'))}</figure>
  </div>
</section>

<aside class="ui-landing-signin" id="signin">
  ${card({ user, canSignUp })}
</aside>

<div class="ui-landing-sections">
  <section class="ui-landing-section" id="features">
    <p class="eyebrow">${esc(t('landing.features.eyebrow'))}</p>
    <h2>${esc(t('landing.features.title'))}</h2>
    <p class="lead">${esc(t('landing.features.lead'))}</p>
    ${showcase}
    <h3 class="wall-title">${esc(t('landing.wall.title'))}</h3>
    <p class="wall-lead">${esc(t('landing.wall.lead'))}</p>
    <ul class="question-wall">${wall}</ul>
    <ul class="details-grid">
      ${details}
    </ul>
  </section>

  <section class="ui-landing-section" id="how">
    <p class="eyebrow">${esc(t('landing.how.eyebrow'))}</p>
    <h2>${esc(t('landing.how.title'))}</h2>
    <p class="lead">${esc(t('landing.how.lead'))}</p>
    <ol class="steps">
      ${steps}
    </ol>
    <figure class="how-shot">${shot('setup', t('landing.how.alt'))}<figcaption>${esc(t('landing.how.caption'))}</figcaption></figure>
  </section>

  <section class="ui-landing-section" id="storytellers">
    <p class="eyebrow">${esc(t('landing.storytellers.eyebrow'))}</p>
    <h2>${esc(t('landing.storytellers.title'))}</h2>
    <p class="lead">${esc(t('landing.storytellers.lead'))}</p>
    <div class="for-storytellers">
      <figure class="phone">${shot('phone-welcome', t('landing.storytellers.alt'))}</figure>
      <ul class="points">
      ${points}
      </ul>
    </div>
  </section>

  <section class="ui-landing-section" id="data">
    <p class="eyebrow">${esc(t('landing.data.eyebrow'))}</p>
    <h2>${esc(t('landing.data.title'))}</h2>
    <p class="lead">${esc(t('landing.data.lead'))}</p>
    <ul class="data-cards">
      ${cards}
    </ul>
  </section>

  <section class="ui-landing-section" id="faq">
    <p class="eyebrow">${esc(t('landing.faq.eyebrow'))}</p>
    <h2>${esc(t('landing.faq.title'))}</h2>
    <div class="faq">
      ${faq}
    </div>
  </section>
</div>
</main>`,
  })
}

/**
 * The User guide as a page of its own, /guide: <ui-guide history> shows the topics, the topic being in the address after
 * the #. `title`: the compiled guide's own ("User guide · Heirloom").
 */
export function guidePage({ user = null, title }) {
  return layout({
    title: t('guide.title'),
    fullTitle: title,
    user,
    guide: true,
    bodyClass: 'page',
    body: `<main class="narrow-page guide-main"><h1>${esc(t('guide.title'))}</h1><ui-guide history></ui-guide></main>`,
  })
}

/** A page with a title, one paragraph and a way back. */
export function messagePage({ title, message, status = 200, user = null, back = null }) {
  return {
    status,
    html: layout({
      title,
      user,
      bodyClass: 'page',
      body: `<main class="narrow-page"><h1>${esc(title)}</h1><p>${esc(message)}</p><p><a href="${esc(back || (user ? '/app' : landingPath(currentLanguage())))}">${esc(t('common.back'))}</a></p></main>`,
    }),
  }
}

/**
 * The error page: 404 "Page not found" or 500 "Something went wrong", in the app's look and the request's language, with a
 * link to the home page. Its words are ui/error.js's, which fills them again in the browser; no detail of the error is ever
 * shown.
 */
export function errorPage({ status = 404, user = null }) {
  const kind = status >= 500 ? 500 : 404
  const [title, text] = kind === 500 ? [t('common.error_title'), t('common.internal_error')] : [t('common.not_found_title'), t('common.not_found')]
  return layout({
    title,
    user,
    error: kind,
    bodyClass: 'ui-error-page',
    body: `<main class="ui-error">
<h1 data-ui-error-title>${esc(title)}</h1>
<p data-ui-error-text>${esc(text)}</p>
<p><a href="${esc(user ? '/app' : landingPath(currentLanguage()))}" data-ui-error-home>${esc(t('common.go_home'))}</a></p>
</main>`,
  })
}
