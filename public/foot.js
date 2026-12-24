// Heirloom's part of the foot of a storyteller's page: the element is <ui-sidebar-foot> (ui/sidebar-foot.js). Its theme
// button only asks (a bubbling ui-theme-cycle); the preference is ours: light, dark and system in turn, shown at once
// (html[data-ui-theme], which heirloom.css maps to the colours), kept by the server with the account (POST /api/theme),
// and set back on the foot as `theme` and `effective` (what the page shows now, light or dark).
(function () {
  var foot = document.querySelector('ui-sidebar-foot')
  if (!foot) return
  var dark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
  var ORDER = ['system', 'light', 'dark']

  function current() {
    var t = document.documentElement.getAttribute('data-ui-theme')
    return t === 'light' || t === 'dark' ? t : 'system'
  }
  function show(theme) {
    foot.setAttribute('theme', theme)
    foot.setAttribute('effective', theme === 'system' ? (dark && dark.matches ? 'dark' : 'light') : theme)
  }
  show(current())
  if (dark && dark.addEventListener) dark.addEventListener('change', function () { show(current()) })

  foot.addEventListener('ui-theme-cycle', function () {
    var next = ORDER[(ORDER.indexOf(current()) + 1) % ORDER.length]
    if (next === 'system') document.documentElement.removeAttribute('data-ui-theme')
    else document.documentElement.setAttribute('data-ui-theme', next)
    show(next)
    var csrf = document.querySelector('meta[name="heirloom-csrf"]')
    if (!csrf) return
    fetch('/api/theme', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrf: csrf.content, theme: next }),
      signal: AbortSignal.timeout(4000),
    }).catch(function () {})
  })
})()
