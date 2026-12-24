// Heirloom's part of the User guide; the element itself is ui/guide.js. Loaded after it on every page that shows
// <ui-guide>: the foot at the bottom of a signed-in page (its User guide button opens the guide in a dialog of its own),
// and /guide.
// - UIGuide.open(topic) is answered by the foot's own guide; on a page with no <ui-guide> (ui-guide-request reaches nobody)
//   the person goes to /guide#topic. The "New here?" link of the first visit opens the guide's dialog the same way.
document.addEventListener('ui-guide-request', function (event) {
  var topic = event.detail && event.detail.topic;
  if (!document.querySelector('ui-guide')) {
    location.assign('/guide' + (topic ? '#' + topic : ''));
  }
});

document.addEventListener('click', function (event) {
  var link = event.target.closest && event.target.closest('a[href^="/guide#"]');
  if (!link || !window.UIGuide || !document.querySelector('ui-guide[launcher]') || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  window.UIGuide.open(link.getAttribute('href').slice('/guide#'.length));
});
