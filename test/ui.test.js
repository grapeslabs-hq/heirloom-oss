// The pages around the stories: what every page loads, titles and languages, error pages, the landing page as the settings
// make it, the User guide and the choices in the foot of the page.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { start, signIn, guest, createProject, fakeAi, fakeMailer, linkIn, PERSON, SAME_ORIGIN } from './helpers.js'
import { CODES } from '../server/i18n.js'

const HTML = { accept: 'text/html,application/xhtml+xml' }

test('every script, stylesheet and picture a page asks for is served, and no page loads anything from another site', async () => {
  const t = await start()
  try {
    const me = await signIn(t, PERSON)
    const g = guest(t)
    const { id } = await createProject(me)
    const invitation = linkIn(t.mailer.sent[0].text, 's')
    const welcome = await g.get(invitation)
    const q = (await g.post(invitation, { action: 'confirm', when: 'now' })).headers.get('location')
    await g.post(q, { action: 'answer', text: 'x' })
    const story = t.db.storiesOf(id)[0]
    const pages = {
      welcome, '/': await t.req('/'), '/about': await t.req('/about'), '/signin': await t.req('/signin'), '/signup': await t.req('/signup'), '/forgot': await t.req('/forgot'),
      '/guide': await t.req('/guide'), '/app': await me.get('/app'), '/app/new': await me.get('/app/new'), project: await me.get(`/app/p/${id}`),
      story: await me.get(`/app/p/${id}/s/${story.id}`), family: await me.get(`/app/p/${id}/family`), book: await me.get(`/app/p/${id}/book`),
      print: await me.get(`/app/p/${id}/book/print`), export: await me.get(`/app/p/${id}/export`), '/account': await me.get('/account'), '/nope': await t.req('/nope', { headers: HTML }),
    }
    const seen = new Set()
    for (const [name, r] of Object.entries(pages)) {
      const html = await r.text()
      assert.match(html, /<title>[^<]+<\/title>/, name)
      assert.match(html, /<meta name="robots" content="noindex/, name)
      assert.doesNotMatch(r.headers.get('content-security-policy'), /https:\/\/|unsafe-eval/, name)
      for (const [, src] of html.matchAll(/<(?:script[^>]* src|img[^>]* src|link[^>]* href)="([^"]+)"/g)) {
        assert.ok(src.startsWith('/') && !src.startsWith('//'), `${name} loads ${src}`)
        seen.add(src)
      }
    }
    for (const src of seen) {
      const r = await t.req(src)
      assert.equal(r.status, 200, src)
      if (!src.endsWith('.js')) continue
      for (const [, spec] of (await r.text()).matchAll(/^\s*import [^'"]*['"](\.[^'"]+)['"]/gm)) {
        const next = new URL(spec, `http://x${src}`).pathname
        assert.equal((await t.req(next)).status, 200, `${src} imports ${spec}`)
      }
    }
    for (const code of CODES) for (const p of [`/locales/${code}.json`, `/guide/${code}.json`]) assert.equal((await t.req(p)).status, 200, p)
  } finally { await t.close() }
})

test('the landing page says only what this server does', async () => {
  const off = await start({ mailer: fakeMailer(), settings: { filesEnabled: false, familyEnabled: false, bookEnabled: false } })
  const on = await start({ mailer: fakeMailer(), ai: fakeAi() })
  try {
    const bare = await (await off.req('/')).text()
    const full = await (await on.req('/')).text()
    // the panels of what is switched off (and, without AI, everything said about AI) are not there
    for (const words of [/showcase-family/, /showcase-book/, /What if they would rather talk than type\?/, /\bAI\b/]) {
      assert.doesNotMatch(bare, words)
      assert.match(full, words)
    }
    for (const page of [bare, full]) assert.doesNotMatch(page, /\{\w+\}|undefined/)
  } finally { await off.close(); await on.close() }
})

test('signed in, / goes to the app and /about stays; a language picked in the foot is remembered', async () => {
  const t = await start()
  try {
    assert.match(await (await t.req('/it/')).text(), /<html lang="it"/)
    assert.equal((await t.req('/', { headers: { cookie: 'ui_lang=de' } })).headers.get('location'), '/de/')
    const me = await signIn(t, PERSON)
    assert.equal((await me.get('/')).headers.get('location'), '/app')
    assert.equal((await me.get('/about')).status, 200)
    const post = (p, fields) => me.post(p, { csrf: me.csrf, ...fields })
    assert.equal((await post('/api/language', { language: 'sv' })).status, 200)
    assert.match(await (await me.get('/app')).text(), /<html lang="sv"/)
    assert.equal((await post('/api/language', { language: 'xx' })).status, 400)
    assert.equal((await post('/api/theme', { theme: 'dark' })).status, 200)
    assert.match(await (await me.get('/app')).text(), /data-ui-theme="dark"/)
    assert.equal((await me.post('/api/theme', { csrf: 'wrong', theme: 'light' })).status, 403)
    assert.equal((await t.req('/api/theme', { method: 'POST', headers: SAME_ORIGIN })).status, 401)
  } finally { await t.close() }
})

test('an unknown address is a page in the visitor\'s language for a browser and Problem Details for anything else', async () => {
  const t = await start()
  try {
    const r = await t.req('/nope', { headers: HTML })
    assert.equal(r.status, 404)
    assert.match(await r.text(), /<h1/)
    assert.match(await (await t.req('/nope', { headers: { ...HTML, cookie: 'ui_lang=de' } })).text(), /<html lang="de"/)
    const plain = await t.req('/nope')
    assert.equal(plain.headers.get('content-type'), 'application/problem+json')
    assert.deepEqual(await (await t.req('/healthz')).json(), { status: 'ok' })
    assert.equal((await t.req('/nope', { method: 'DELETE' })).status, 405)
  } finally { await t.close() }
})

test('a body that is too large or too slow is dropped, and the server carries on', async () => {
  const t = await start({ bodyMs: 200 })
  try {
    const me = await signIn(t, PERSON)
    const big = await me.post('/app/projects', { csrf: me.csrf, name: 'x'.repeat(200_000) })
    assert.ok(big.status >= 400 && big.status < 500, String(big.status))
    const slow = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('email=a')) } })
    await assert.rejects(t.req('/signin', { method: 'POST', headers: { ...SAME_ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, body: slow, duplex: 'half' }))
    assert.equal((await t.req('/healthz')).status, 200)
  } finally { await t.close() }
})

test('the User guide is built for every language, and every text is translated', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  execFileSync(process.execPath, ['scripts/check-locales.mjs'], { cwd: root, stdio: 'pipe' })
  for (const code of CODES) {
    const guide = JSON.parse(fs.readFileSync(new URL(`../public/guide/${code}.json`, import.meta.url), 'utf8'))
    assert.ok(guide.title && JSON.stringify(guide).length > 1500, code)
  }
})
