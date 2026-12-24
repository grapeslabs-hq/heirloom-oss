// Plays a voice memo on the family read page and the audio page of a printed QR code. Storage serves audio as a download, so the
// page fetches the file (through this app, which answers with a short-lived link) and plays it from memory with the right type.
(function () {
  'use strict';
  var body = document.querySelector('[data-base]');
  if (!body) return;
  var base = body.getAttribute('data-base');
  Array.prototype.forEach.call(document.querySelectorAll('.media-audio'), function (li) {
    var button = li.querySelector('[data-play]');
    var audio = li.querySelector('audio');
    if (!button || !audio) return;
    button.addEventListener('click', function () {
      if (audio.src) { audio.hidden = false; audio.play(); return; }
      button.disabled = true;
      fetch(base + '/' + li.getAttribute('data-id'))
        .then(function (r) { if (!r.ok) throw new Error('unavailable'); return r.arrayBuffer(); })
        .then(function (bytes) {
          audio.src = URL.createObjectURL(new Blob([bytes], { type: li.getAttribute('data-type') || 'audio/mp4' }));
          audio.hidden = false; button.hidden = true; audio.play();
        })
        .catch(function () { button.disabled = false; });
    });
  });
})();
