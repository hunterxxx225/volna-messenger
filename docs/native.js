/* Мост в нативное приложение «Волна» (Android WebView).
   В обычном браузере этот файл ничего не делает. */
(function () {
  var N = window.VolnaNative;
  if (!N) return;

  // в локальной сборке service worker не нужен: файлы и так лежат внутри APK.
  // в облачной — наоборот, он кеширует интерфейс и приложение открывается мгновенно
  var isCloud = !!(window.VOLNA_CLOUD && window.VOLNA_CLOUD.url);
  if (!isCloud) window.__volnaNoSW = true;

  // ---------- уведомления и вибрация (работают и в облаке, и локально) ----------
  window.__volnaNotify = {
    notify: function (title, body) {
      try { if (N.notify) N.notify(title, body); } catch (e) {}
    },
    notifyChat: function (title, body, chatId) {
      try {
        if (N.notifyChat) N.notifyChat(title, body, String(chatId == null ? '' : chatId));
        else if (N.notify) N.notify(title, body);
      } catch (e) {}
    },
    clearChat: function (chatId) {
      try { if (N.clearChat) N.clearChat(String(chatId == null ? '' : chatId)); } catch (e) {}
    },
    isForeground: function () {
      try {
        if (N.isForeground) return !!N.isForeground();
        return !(document.hidden || document.visibilityState === 'hidden');
      } catch (e) {
        return !document.hidden;
      }
    },
    notifyCall: function (title, body) {
      try { if (N.notifyCall) N.notifyCall(title, body); } catch (e) {}
    },
    clearCall: function () {
      try { if (N.clearCall) N.clearCall(); } catch (e) {}
    },
    vibrate: function (pattern) {
      try { if (N.vibrate) N.vibrate(String(pattern)); } catch (e) {}
    },
    callAudio: function (on) {
      try { if (N.callAudio) N.callAudio(!!on); } catch (e) {}
    },
    setSpeaker: function (on) {
      try { if (N.setSpeaker) N.setSpeaker(!!on); } catch (e) {}
    },
    keepAlive: function () {
      try { if (N.keepAlive) N.keepAlive(); } catch (e) {}
    },
    requestNotifPerm: function () {
      try { if (N.requestNotifPerm) N.requestNotifPerm(); } catch (e) {}
    },
    notifEnabled: function () {
      try { return N.notifEnabled ? !!N.notifEnabled() : true; } catch (e) { return true; }
    },
    openNotifSettings: function () {
      try { if (N.openNotifSettings) N.openNotifSettings(); } catch (e) {}
    }
  };

  if (isCloud) return;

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
        if (N.base()) showOffline(); else showSetup('');
        throw new Error('Сервер недоступен');
      }
      hideOffline();
      return new Response(r.bytes.length ? r.bytes : null, { status: r.status });
    });
  };

  // ---------- баннер «нет связи» ----------
  function showOffline() {
    if (document.getElementById('volna-offline')) return;
    var el = document.createElement('div');
    el.id = 'volna-offline';
    el.style.cssText = 'position:fixed;left:8px;right:8px;top:8px;z-index:9998;background:#3b1f26;' +
      'color:#ffd0d0;border-radius:12px;padding:10px 12px;font:14px/1.35 sans-serif;display:flex;' +
      'gap:8px;align-items:center;box-shadow:0 6px 20px rgba(0,0,0,.45)';
    var txt = document.createElement('div');
    txt.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis';
    txt.textContent = 'Нет связи с сервером' + (N.base() ? ' · ' + N.base().replace(/^https?:\/\//, '') : '');
    var retry = document.createElement('button');
    retry.textContent = 'Повторить';
    retry.style.cssText = 'background:#2b5278;border:0;border-radius:8px;color:#fff;padding:7px 10px;font-size:13px';
    retry.onclick = function () { el.remove(); location.reload(); };
    var change = document.createElement('button');
    change.textContent = 'Адрес';
    change.style.cssText = 'background:transparent;border:1px solid #b56;border-radius:8px;color:#ffd0d0;padding:6px 10px;font-size:13px';
    change.onclick = function () { el.remove(); showSetup(''); };
    el.append(txt, retry, change);
    document.body.appendChild(el);
  }

  function hideOffline() {
    var e = document.getElementById('volna-offline');
    if (e) e.remove();
  }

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
      '<input id="volna-addr" placeholder="192.168.1.50:8765 или https://…" ' +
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
    if (N.base()) {
      var cancel = document.createElement('button');
      cancel.textContent = 'Отмена';
      cancel.style.cssText = 'width:100%;max-width:320px;background:transparent;border:0;' +
        'color:#7d8e9e;padding:10px;font-size:14px';
      cancel.onclick = function () { box.remove(); };
      box.appendChild(cancel);
    }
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
