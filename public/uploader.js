// Voice memos, photos and dictation on an answer (server/views-media.js is the markup; server/routes-media.js the calls).
// Everything here only adds to a page that works without it: the list of files is plain HTML and the answer is a form.
// The bytes go straight from the browser to the server with the signed link it hands out; nothing is kept
// in the browser. Playback fetches the file and plays it from memory (the server serves audio as a download, so the page
// gives the player the right type itself).
(function () {
  var root = document.getElementById('media');
  if (!root) return;
  var d = root.dataset;
  var base = d.base;
  var csrf = (document.querySelector('meta[name="heirloom-csrf"]') || {}).content || '';
  var status = root.querySelector('.media-status');
  var list = root.querySelector('.media-list');
  var say = function (key) { status.textContent = key ? (d['t' + key] || d.tErrGeneric || '') : ''; };
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var clock = function (s) { return Math.floor(s / 60) + ':' + pad(s % 60); };

  function call(path, body) {
    var headers = { 'Content-Type': 'application/json' };
    if (csrf) headers['X-Heirloom-CSRF'] = csrf;
    return fetch(base + path, { method: 'POST', headers: headers, body: JSON.stringify(body || {}), credentials: 'same-origin' })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j.ok = r.ok; return j; }); });
  }
  function errorKey(j) {
    var e = String(j.error || '').replace('_', '');
    return { type: 'ErrType', size: 'ErrSize', seconds: 'ErrSeconds', count: 'ErrCount', quota: 'ErrQuota', off: 'ErrUnavailable', unavailable: 'ErrUnavailable', retry: 'ErrUnavailable' }[e] || 'ErrGeneric';
  }
  function sha256(buffer) {
    return crypto.subtle.digest('SHA-256', buffer).then(function (h) {
      return Array.prototype.map.call(new Uint8Array(h), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
    });
  }

  // One file: reserve, send to Storage, confirm. Resolves with the confirmed file, or rejects with the message key.
  function upload(bytes, type, kind, seconds) {
    return sha256(bytes).then(function (hash) {
      return call('', { kind: kind, size: bytes.byteLength, contentType: type, sha256: hash, seconds: seconds });
    }).then(function (j) {
      if (!j.ok) throw errorKey(j);
      return fetch(j.uploadURL, { method: 'PUT', headers: j.headers, body: bytes }).then(function (r) {
        if (!r.ok) throw 'ErrUnavailable';
        return call('/' + j.id + '/complete');
      }).then(function (c) { if (!c.ok) throw errorKey(c); c.id = j.id; return c; });
    });
  }

  function removable(li, id) {
    var b = li.querySelector('[data-remove]');
    if (!b) return;
    b.addEventListener('click', function () {
      b.disabled = true;
      call('/' + id + '/remove').then(function (j) { if (j.ok) { li.remove(); refresh(); } else { b.disabled = false; say('ErrGeneric'); } });
    });
  }
  function playable(li, id, type) {
    var b = li.querySelector('[data-play]');
    var audio = li.querySelector('audio');
    if (!b || !audio) return;
    b.addEventListener('click', function () {
      if (audio.src) { audio.hidden = false; audio.play(); return; }
      b.disabled = true;
      call('/' + id + '/link').then(function (j) {
        if (!j.ok) throw 0;
        return fetch(j.url).then(function (r) { if (!r.ok) throw 0; return r.arrayBuffer(); });
      }).then(function (buf) {
        audio.src = URL.createObjectURL(new Blob([buf], { type: type }));
        audio.hidden = false; b.hidden = true; audio.play();
      }).catch(function () { b.disabled = false; say('ErrUnavailable'); });
    });
  }
  Array.prototype.forEach.call(list.querySelectorAll('.media-item'), function (li) {
    removable(li, li.dataset.id);
    if (li.classList.contains('media-audio')) playable(li, li.dataset.id, li.dataset.type);
  });

  function photoCount() { return list.querySelectorAll('.media-photo').length; }
  function hasMemo() { return list.querySelectorAll('.media-audio').length > 0; }
  var record = root.querySelector('[data-record]');
  var pick = root.querySelector('.media-pick');
  function refresh() {
    if (record) record.hidden = !canRecord || hasMemo();
    if (pick) pick.hidden = photoCount() >= Number(d.maxPhotos || 5);
  }

  function addItem(c, kind, type, seconds) {
    var li = document.createElement('li');
    li.dataset.id = c.id;
    if (kind === 'photo') {
      li.className = 'media-item media-photo';
      li.innerHTML = '<a><img alt="" loading="lazy"></a><button type="button" class="linklike" data-remove></button>';
      li.querySelector('a').href = base + '/' + c.id;
      li.querySelector('img').src = base + '/' + c.id;
    } else {
      li.className = 'media-item media-audio'; li.dataset.type = type;
      li.innerHTML = '<button type="button" class="ui-btn" data-play></button><audio controls hidden></audio><a class="ui-btn"></a><button type="button" class="linklike" data-remove></button>';
      li.querySelector('[data-play]').textContent = d.tListen + (seconds ? ' (' + clock(seconds) + ')' : '');
      var a = li.querySelector('a'); a.href = base + '/' + c.id; a.textContent = d.tDownload;
    }
    li.querySelector('[data-remove]').textContent = d.tRemove;
    list.appendChild(li);
    removable(li, c.id);
    if (kind === 'audio') playable(li, c.id, type);
    refresh();
  }

  // ---- photos: shrunk in the browser when large (saves a phone's data and the person's storage), then sent one by one
  function shrink(file) {
    var small = file.size < 2.5 * 1024 * 1024;
    return createImageBitmap(file).then(function (bmp) {
      var scale = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
      if (small && scale === 1) { bmp.close && bmp.close(); return file.arrayBuffer().then(function (b) { return { bytes: b, type: file.type }; }); }
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close && bmp.close();
      return new Promise(function (resolve, reject) { canvas.toBlob(function (blob) { blob ? resolve(blob) : reject(); }, 'image/jpeg', 0.85); })
        .then(function (blob) { return blob.arrayBuffer().then(function (b) { return { bytes: b, type: 'image/jpeg' }; }); });
    }).catch(function () { return file.arrayBuffer().then(function (b) { return { bytes: b, type: file.type }; }); });
  }
  var input = root.querySelector('[data-photos]');
  if (input && window.crypto && crypto.subtle && window.fetch) {
    pick.hidden = false;
    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      input.value = '';
      var chain = Promise.resolve();
      files.forEach(function (file) {
        chain = chain.then(function () {
          if (photoCount() >= Number(d.maxPhotos || 5)) { say('ErrCount'); return; }
          say('Uploading');
          return shrink(file).then(function (p) { return upload(p.bytes, p.type, 'photo'); })
            .then(function (c) { addItem(c, 'photo'); say('Sent'); })
            .catch(function (key) { say(typeof key === 'string' ? key : 'ErrGeneric'); });
        });
      });
    });
  }

  // ---- the voice memo: MediaRecorder, with the type this browser can make (Safari: mp4, others: webm or ogg)
  var canRecord = false;
  var types = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
  var chosen = '';
  if (record && window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.crypto && crypto.subtle) {
    chosen = types.filter(function (m) { return MediaRecorder.isTypeSupported(m); })[0] || '';
    canRecord = true;
  }
  var panel = root.querySelector('[data-recorder]');
  function recorder() {
    var chunks = [], rec, stream, started, timer, blob;
    panel.hidden = false; panel.innerHTML = '';
    var line = document.createElement('p'); line.className = 'meta'; panel.appendChild(line);
    var row = document.createElement('p'); row.className = 'row'; panel.appendChild(row);
    function btn(text, fn, cls) { var b = document.createElement('button'); b.type = 'button'; b.className = cls || 'ui-btn'; b.textContent = text; b.addEventListener('click', fn); row.appendChild(b); return b; }
    function close() { panel.hidden = true; panel.innerHTML = ''; if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); clearInterval(timer); refresh(); }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (s) {
      stream = s;
      rec = chosen ? new MediaRecorder(s, { mimeType: chosen }) : new MediaRecorder(s);
      rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = function () {
        clearInterval(timer);
        var seconds = Math.max(1, Math.round((Date.now() - started) / 1000));
        var type = (rec.mimeType || chosen || 'audio/mp4').split(';')[0];
        blob = new Blob(chunks, { type: type });
        stream.getTracks().forEach(function (t) { t.stop(); });
        row.innerHTML = '';
        var player = document.createElement('audio'); player.controls = true; player.src = URL.createObjectURL(blob);
        panel.insertBefore(player, row); line.textContent = clock(seconds);
        var use = btn(d.tUse, function () {
          use.disabled = true; say('Uploading');
          blob.arrayBuffer().then(function (bytes) { return upload(bytes, type, 'audio', seconds); })
            .then(function (c) { close(); addItem(c, 'audio', type, seconds); say('Sent'); })
            .catch(function (key) { use.disabled = false; say(typeof key === 'string' ? key : 'ErrGeneric'); });
        }, 'ui-btn ui-btn-primary');
        btn(d.tAgain, function () { player.remove(); chunks = []; close(); record.click(); });
      };
      rec.start();
      started = Date.now();
      var stop = btn(d.tStop, function () { if (rec.state !== 'inactive') rec.stop(); stop.remove(); }, 'ui-btn ui-btn-primary');
      timer = setInterval(function () {
        var s = Math.round((Date.now() - started) / 1000);
        line.textContent = d.tRecording + ' ' + clock(s);
        if (s >= Number(d.maxSeconds || 600) && rec.state !== 'inactive') rec.stop();
      }, 500);
    }).catch(function () { close(); say('MicDenied'); });
  }
  if (record && canRecord) { record.hidden = false; record.addEventListener('click', function () { say(''); recorder(); }); }
  else if (record) { say('Unsupported'); }
  refresh();

  // ---- dictation: the browser's own speech to text, where there is one (nothing is sent to Heirloom but the text typed)
  var dictate = root.querySelector('[data-dictate]');
  var Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  var box = document.getElementById('text');
  if (dictate && Speech && box) {
    var on = null;
    dictate.hidden = false;
    dictate.addEventListener('click', function () {
      if (on) { on.stop(); return; }
      on = new Speech(); on.lang = d.lang; on.interimResults = false; on.continuous = true;
      dictate.textContent = d.tDictateStop;
      on.onresult = function (e) {
        var said = '';
        for (var i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) said += e.results[i][0].transcript;
        if (said) { box.value += (box.value && !/\s$/.test(box.value) ? ' ' : '') + said.trim(); box.dispatchEvent(new Event('input', { bubbles: true })); }
      };
      on.onend = function () { on = null; dictate.textContent = d.tDictate || dictate.textContent; };
      on.onerror = function () { on = null; dictate.textContent = d.tDictate || dictate.textContent; };
      on.start();
    });
    dictate.textContent = d.tDictate || dictate.textContent;
  }
})();
