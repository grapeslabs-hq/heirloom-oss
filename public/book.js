// "Save as PDF": waits until the photos have loaded and opens
// the browser's print window, where the destination "Save as PDF" makes the file. Nothing leaves the browser.
(function () {
  'use strict';
  var button = document.querySelector('[data-book-print]');
  if (!button) return;
  button.addEventListener('click', function () {
    var waiting = Array.prototype.filter.call(document.images, function (img) { return !img.complete; });
    var label = button.textContent;
    if (waiting.length) { button.disabled = true; button.textContent = button.getAttribute('data-t-loading') || label; }
    Promise.all(waiting.map(function (img) { return new Promise(function (done) { img.addEventListener('load', done); img.addEventListener('error', done); }); })).then(function () {
      button.disabled = false; button.textContent = label; window.print();
    });
  });
})();
