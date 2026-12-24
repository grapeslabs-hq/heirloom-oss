// The setup of a new storyteller (/app/new): shows one step at a time with a progress bar, fills the relationship from a
// button, shows the day or the day of the month for the chosen rhythm, guesses the time zone, and keeps the preview of the
// invitation in step with what is typed. Without this file the page is one form with every step shown, and works the same:
// every check is the server's.
(function () {
  var root = document.querySelector('[data-setup]');
  var form = document.getElementById('setup-form');
  if (!root || !form) return;
  var steps = Array.prototype.slice.call(form.querySelectorAll('.step'));
  var bars = Array.prototype.slice.call(root.querySelectorAll('.progress li'));
  var current = Math.min(Math.max(Number(root.getAttribute('data-first-step')) || 1, 1), steps.length);

  root.classList.add('js-setup');
  Array.prototype.forEach.call(root.querySelectorAll('.progress, .step-nav, .js-only'), function (el) { el.hidden = false; });

  function show(n, focus) {
    current = n;
    steps.forEach(function (s, i) { s.classList.toggle('current', i + 1 === n); });
    bars.forEach(function (b, i) {
      b.classList.toggle('done', i + 1 < n);
      if (i + 1 === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });
    if (focus) {
      var first = steps[n - 1].querySelector('input:not([type=hidden]), select, textarea');
      if (first) first.focus({ preventScroll: true });
      root.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function valid(n) {
    var fields = steps[n - 1].querySelectorAll('input, select, textarea');
    for (var i = 0; i < fields.length; i++) {
      if (fields[i].offsetParent !== null && !fields[i].checkValidity()) { fields[i].reportValidity(); return false; }
    }
    return true;
  }

  form.addEventListener('click', function (e) {
    var t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-next')) { e.preventDefault(); if (valid(current)) show(current + 1, true); }
    else if (t.hasAttribute('data-back')) { e.preventDefault(); show(current - 1, true); }
    else if (t.hasAttribute('data-fill')) {
      e.preventDefault();
      var box = document.getElementById(t.getAttribute('data-fill'));
      if (box) { box.value = t.getAttribute('data-value'); box.dispatchEvent(new Event('input', { bubbles: true })); }
    }
  });
  // Enter in a field moves to the next step instead of sending the form early.
  form.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'BUTTON' || current === steps.length) return;
    e.preventDefault();
    if (valid(current)) show(current + 1, true);
  });
  // A field the server marked wrong opens on its step even when the browser would refuse to submit from another one.
  form.addEventListener('invalid', function (e) {
    var step = e.target.closest('.step');
    var n = steps.indexOf(step) + 1;
    if (n && n !== current) show(n, false);
  }, true);

  // The rhythm: the day of the week for weekly and two-weekly questions, the day of the month for monthly ones.
  function cadence() {
    var picked = form.querySelector('input[name=cadence]:checked');
    var value = picked ? picked.value : 'weekly';
    Array.prototype.forEach.call(form.querySelectorAll('[data-for-cadence]'), function (el) {
      el.hidden = el.getAttribute('data-for-cadence').split(' ').indexOf(value) === -1;
    });
  }
  form.addEventListener('change', function (e) { if (e.target.name === 'cadence') cadence(); });
  cadence();

  // The time zone: the browser's own, when the server only knew UTC (the storyteller can be elsewhere: it stays editable).
  var zone = document.getElementById('timezone');
  if (zone && zone.getAttribute('data-detect-zone') === '1') {
    try { var z = Intl.DateTimeFormat().resolvedOptions().timeZone; if (z) zone.value = z; } catch (err) { /* keep UTC */ }
  }

  // The preview of the invitation.
  var greet = document.querySelector('[data-greeting]');
  var nameBox = document.getElementById('name');
  var noteBox = document.getElementById('note');
  var noteWrap = document.querySelector('[data-note-wrap]');
  var noteText = document.querySelector('[data-note]');
  function preview() {
    if (greet && nameBox) {
      var n = nameBox.value.trim() || greet.getAttribute('data-fallback');
      greet.textContent = greet.getAttribute('data-template').replace('{name}', n);
    }
    if (noteBox && noteWrap && noteText) {
      noteText.textContent = noteBox.value.trim();
      noteWrap.hidden = !noteBox.value.trim();
    }
  }
  form.addEventListener('input', preview);
  preview();
  show(current, false);
})();
