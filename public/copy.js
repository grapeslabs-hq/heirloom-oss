// Copies the family read link: the button next to the field that holds it (a field to select stays for browsers that refuse).
(function () {
  'use strict';
  Array.prototype.forEach.call(document.querySelectorAll('[data-copy]'), function (button) {
    var input = document.querySelector('[data-copy-source]');
    if (!input) return;
    var label = button.textContent;
    input.addEventListener('focus', function () { input.select(); });
    button.addEventListener('click', function () {
      input.select();
      try { input.setSelectionRange(0, input.value.length); } catch (e) { /* iOS Safari needs this to keep the selection */ }
      var done = function () { button.textContent = button.getAttribute('data-t-done') || label; setTimeout(function () { button.textContent = label; }, 2500); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(input.value).then(done, function () { try { document.execCommand('copy'); done(); } catch (e) { /* the field stays selected */ } });
      else { try { document.execCommand('copy'); done(); } catch (e) { /* the field stays selected */ } }
    });
  });
})();
