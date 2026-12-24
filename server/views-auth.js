// The pages of an account (server/auth.js): sign in, sign up, confirm an address, a new password, and the Account page.
// Plain forms that post to the server; they work without JavaScript (public/tz.js only fills in the time zone).
import { t, currentLanguage } from './i18n.js'
import { esc } from './html.js'
import { layout, signInHref } from './views.js'
import { MIN_PASSWORD, MAX_PASSWORD } from './password.js'

const input = (name, label, { type = 'text', value = '', autocomplete = 'off', extra = '', id = `auth-${name}` } = {}) =>
  `<p class="field"><label for="${id}">${esc(label)}</label><input id="${id}" name="${name}" type="${type}" value="${esc(value)}" autocomplete="${autocomplete}" required ${extra}></p>`
const newPassword = (name = 'password') => input(name, t('auth.password.new'), { type: 'password', autocomplete: 'new-password', extra: `minlength="${MIN_PASSWORD}" maxlength="${MAX_PASSWORD}" aria-describedby="auth-${name}-hint"` })
  + `<p class="hint" id="auth-${name}-hint">${esc(t('auth.password.hint', { count: MIN_PASSWORD }))}</p>`
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${esc(value)}">`
const problem = (error) => (error ? `<p class="flash flash-error" role="alert">${esc(error)}</p>` : '')
const link = (href, words) => `<a href="${esc(href)}">${esc(words)}</a>`
const form = (action, fields, button, cls = 'ui-btn-primary') => `<form method="post" action="${action}" class="stack">${fields}<p><button class="ui-btn ${cls}">${esc(button)}</button></p></form>`
const authPage = (title, body, user = null) => layout({ title, user, bodyClass: 'page auth-page', body: `<main class="narrow-page">\n<h1>${esc(title)}</h1>\n${body}\n</main>` })

export function signInPage({ next = '/app', email = '', error = '', canSignUp = false }) {
  return authPage(t('auth.signin.title'), `${problem(error)}${form('/signin', hidden('next', next) + hidden('tz', '')
    + input('email', t('auth.email'), { type: 'email', value: email, autocomplete: 'username' })
    + input('password', t('auth.password'), { type: 'password', autocomplete: 'current-password' }), t('auth.signin.button'))}
<p>${link('/forgot', t('auth.forgot.link'))}</p>${canSignUp ? `\n<p>${esc(t('signin.card.new'))} ${link(signInHref(next, '/signup'), t('signin.card.create'))}</p>` : ''}`)
}

export function signUpPage({ next = '/app', name = '', email = '', error = '', needCode = false }) {
  return authPage(t('auth.signup.title'), `${problem(error)}${form('/signup', hidden('next', next) + hidden('tz', '') + hidden('lang', currentLanguage())
    + (needCode ? input('code', t('auth.signup.code')) + `<p class="hint">${esc(t('auth.signup.code_hint'))}</p>` : '')
    + input('name', t('auth.name'), { value: name, autocomplete: 'name', extra: 'maxlength="100"' })
    + input('email', t('auth.email'), { type: 'email', value: email, autocomplete: 'username', extra: 'maxlength="254"' })
    + newPassword(), t('auth.signup.button'))}
<p>${link(signInHref(next), t('auth.signin.have_account'))}</p>`)
}

export const signUpClosedPage = ({ next = '/app' } = {}) => authPage(t('auth.signup.title'), `<p>${esc(t('auth.signup.closed'))}</p>\n<p>${link(signInHref(next), t('auth.signin.button'))}</p>`)

export const checkMailPage = ({ email }) => authPage(t('auth.check_mail.title'), `<p>${esc(t('auth.check_mail.text', { email }))}</p>\n<p>${link(signInHref('/app'), t('auth.signin.button'))}</p>`)

export function verifyPage({ token, next = '/app', email, error = '' }) {
  return authPage(t('auth.verify.title'), `${problem(error)}<p>${esc(t('auth.verify.text', { email }))}</p>
${form('/verify', hidden('token', token) + hidden('next', next) + input('password', t('auth.password'), { type: 'password', autocomplete: 'current-password' }), t('auth.verify.button'))}
<p>${link('/forgot', t('auth.forgot.link'))}</p>`)
}

export function forgotPage({ mail = true, error = '', sent = '' }) {
  if (!mail) return authPage(t('auth.forgot.title'), `<p>${esc(t('auth.forgot.no_mail'))}</p>\n<p>${link(signInHref('/app'), t('auth.signin.button'))}</p>`)
  if (sent) return authPage(t('auth.forgot.title'), `<p>${esc(t('auth.forgot.sent', { email: sent }))}</p>\n<p>${link(signInHref('/app'), t('auth.signin.button'))}</p>`)
  return authPage(t('auth.forgot.title'), `${problem(error)}<p>${esc(t('auth.forgot.text'))}</p>
${form('/forgot', input('email', t('auth.email'), { type: 'email', autocomplete: 'username' }), t('auth.forgot.button'))}`)
}

export const resetPage = ({ token, error = '' }) => authPage(t('auth.reset.title'), `${problem(error)}${form('/reset', hidden('token', token) + newPassword(), t('auth.reset.button'))}`)
export const resetDonePage = () => authPage(t('auth.reset.title'), `<p>${esc(t('auth.reset.done'))}</p>\n<p>${link(signInHref('/app'), t('auth.signin.button'))}</p>`)
export const linkExpiredPage = () => authPage(t('auth.expired.title'), `<p>${esc(t('auth.expired.text'))}</p>\n<p>${link(signInHref('/app'), t('auth.signin.button'))}</p>`)

/** The Account page: the person's name, password, and deleting the account with everything in it. */
export function accountPage({ user, profile, saved = '', error = '' }) {
  const csrf = hidden('csrf', user.csrf)
  const done = saved === 'password' ? t('auth.account.password_saved') : saved === 'profile' ? t('auth.account.saved') : ''
  return authPage(t('auth.account.title'), `${problem(error)}${done ? `<p class="flash" role="status">${esc(done)}</p>` : ''}
<p class="hint">${esc(profile.email)}</p>
${form('/account', csrf + input('name', t('auth.name'), { value: profile.name, autocomplete: 'name', extra: 'maxlength="100"' }), t('auth.account.save'))}
<h2>${esc(t('auth.account.password_title'))}</h2>
${form('/account/password', csrf + `<input type="hidden" autocomplete="username" value="${esc(profile.email)}">` + input('current', t('auth.account.current'), { type: 'password', autocomplete: 'current-password' }) + newPassword(), t('auth.account.password_button'))}
<h2>${esc(t('auth.account.delete_title'))}</h2>
<p>${esc(t('auth.account.delete_text'))}</p>
${form('/account/delete', csrf + input('current', t('auth.account.current'), { type: 'password', autocomplete: 'current-password', id: 'auth-delete' }) + `<p><label class="choice"><input type="checkbox" name="confirm" value="yes" required> ${esc(t('auth.account.delete_check'))}</label></p>`, t('auth.account.delete_button'), 'ui-btn-danger')}
<p><a href="/app">${esc(t('common.back'))}</a></p>`, user)
}
