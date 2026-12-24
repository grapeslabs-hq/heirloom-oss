// The storyteller's answer page: saves what they have typed as a draft, so closing the tab loses nothing. The page works
// without this file (the form posts the answer); this only adds the safety net. Nothing else is stored in the browser.
(function () {
  var form = document.getElementById('answer');
  var box = document.getElementById('text');
  if (!form || !box || !window.fetch) return;
  var say = document.getElementById('saved');
  var url = form.getAttribute('data-draft');
  var timer = null;
  var last = box.value;
  function save() {
    timer = null;
    if (box.value === last) return;
    var text = box.value;
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'text=' + encodeURIComponent(text), credentials: 'same-origin' })
      .then(function (r) { if (r.ok) { last = text; if (say) say.textContent = say.getAttribute('data-saved') || '✓'; } })
      .catch(function () {});
  }
  box.addEventListener('input', function () { if (timer) clearTimeout(timer); timer = setTimeout(save, 1500); });
  window.addEventListener('pagehide', function () { if (timer) { clearTimeout(timer); save(); } });
})();
