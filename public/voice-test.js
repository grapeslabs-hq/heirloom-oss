// The storyteller's five-second microphone check on the welcome page: records a few seconds and plays them back here, in the
// browser. Nothing is sent anywhere. It only tells the page whether the microphone works (a hidden field says so when they
// confirm). Hidden where the browser cannot record.
(function () {
  var box = document.querySelector('[data-voice-test]');
  if (!box || !window.MediaRecorder || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
  box.hidden = false;
  var button = box.querySelector('[data-voice-button]');
  var field = box.querySelector('input[name=voice_test]');
  var say = box.querySelector('.hint');
  var audio = box.querySelector('audio');
  var d = box.dataset;
  var recording = null;
  button.addEventListener('click', function () {
    if (recording) { recording.stop(); return; }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      var chunks = [];
      var rec = new MediaRecorder(stream);
      recording = rec;
      rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = function () {
        stream.getTracks().forEach(function (t) { t.stop(); });
        recording = null; button.textContent = d.tStart;
        audio.src = URL.createObjectURL(new Blob(chunks, { type: rec.mimeType || 'audio/mp4' }));
        audio.hidden = false; field.value = '1'; say.textContent = d.tOk;
      };
      rec.start();
      button.textContent = d.tStop; say.textContent = '';
      setTimeout(function () { if (rec.state !== 'inactive') rec.stop(); }, 5000);
    }).catch(function () { say.textContent = d.tDenied; });
  });
})();
