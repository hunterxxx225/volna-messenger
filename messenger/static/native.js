/* Мост в нативное приложение «Волна» (Android WebView).
   В обычном браузере этот файл ничего не делает. */
(function () {
  var N = window.VolnaNative;
  if (!N) return;

  window.__volnaNoSW = true;

  var pending = new Map();
  var seq = 1;

  window.__volnaDone = function (id, status, b64) {
    var fn = pending.get(id);
    if (!fn) return;
    pending.delete(id);
    fn(status, b64);
  };

  function b64ToBytes(b64) {
    var s = atob(b64 || '');
    var a = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a;
  }

  function blobToB64(blob) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () {
        var s = String(fr.result);
        res(s.slice(s.indexOf(',') + 1));
      };
      fr.onerror = rej;
      fr.readAsDataURL(blob);
    });
  }

  function toB64(body) {
    if (body == null) return Promise.resolve('');
    if (typeof body === 'string') return Promise.resolve(btoa(unescape(encodeURIComponent(body))));
    if (body instanceof Blob) return blobToB64(body);
    return Promise.resolve('');
  }

  var origFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    init = init || {};
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/api/') !== 0) return origFetch(input, init);

    var method = (init.method || (input && input.method) || 'GET').toUpperCase();
    var headers = init.headers || {};
    var ct = headers['Content-Type'] || headers['content-type'] || (init.body ? 'application/json' : '');

    return toB64(init.body).then(function (b64) {
      var id = seq++;
      return new Promise(function (resolve) {
        pending.set(id, function (status, out) {
          resolve({ status: status || 0, bytes: b64ToBytes(out) });
        });
        try {
          N.request(id, method, url, ct, b64);
        } catch (e) {
          pending.delete(id);
          resolve({ status: 0, bytes: new Uint8Array(0) });
        }
      });
    }).then(function (r) {
      if (!r.status) {
        showSetup(N.base() ? 'Сервер не отвечает. Проверьте адрес и Wi-Fi.' : '');
        throw new Error('Сервер недоступен');
      }
      return new Response(r.bytes.length ? r.bytes : null, { status: r.status });
    });
  };

  // ---------- экран настройки адреса сервера ----------
  function showSetup(message) {
    if (document.getElementById('volna-setup')) return;
    var box = document.createElement('div');
    box.id = 'volna-setup';
    box.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#0e1621;' +
      'display:flex;flex-direction:column;align-items:center;justify-content:center;' +
      'padding:24px;gap:14px;font-family:sans-serif;color:#e9edf1';
    box.innerHTML =
      '<div style="width:64px;height:64px;border-radius:50%;background:linear-gradient(160deg,#5288c1,#2b5278);' +
      'display:flex;align-items:center;justify-content:center;font-size:28px;font-weight:600">В</div>' +
      '<div style="font-size:19px;font-weight:600">Подключение к серверу</div>' +
      '<div style="color:#7d8e9e;font-size:13px;text-align:center;max-width:320px">' +
      'Введите адрес, который показывает окно сервера «Волна» на компьютере. ' +
      'Телефон и компьютер должны быть в одной Wi-Fi сети.</div>' +
      '<input id="volna-addr" placeholder="192.168.1.50:8765" ' +
      'style="width:100%;max-width:320px;background:#17212b;border:1px solid #2b5278;border-radius:10px;' +
      'padding:12px;color:#e9edf1;font-size:15px;text-align:center">' +
      '<button id="volna-save" style="width:100%;max-width:320px;background:#2b5278;border:0;border-radius:10px;' +
      'padding:12px;color:#fff;font-size:15px">Подключиться</button>' +
      '<div id="volna-err" style="color:#ffb3b3;font-size:13px;min-height:18px"></div>';
    document.body.appendChild(box);
    var input = box.querySelector('#volna-addr');
    input.value = (N.base() || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
    box.querySelector('#volna-err').textContent = message || '';
    box.querySelector('#volna-save').onclick = function () {
      var raw = input.value.trim().replace(/\/+$/, '');
      if (!raw) return;
      var base;
      if (/^https?:\/\//i.test(raw)) {
        base = raw;
        if (/^http:\/\//i.test(raw) && !/:\d+$/.test(raw.slice(7))) base = raw + ':8765';
      } else if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(raw)) {
        base = 'http://' + (/:\d+$/.test(raw) ? raw : raw + ':8765');
      } else {
        base = 'https://' + raw;
      }
      N.setBase(base);
      if (window.__volnaReload) window.__volnaReload();
      else location.reload();
    };
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') box.querySelector('#volna-save').click();
    });
  }

  window.__volnaSetup = showSetup;
  if (!N.base()) showSetup('');

  function attachServerButton() {
    var b = document.getElementById('btn-server');
    if (!b) return;
    b.classList.remove('hidden');
    b.onclick = function () { showSetup(''); };
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachServerButton);
  } else {
    attachServerButton();
  }
})();
