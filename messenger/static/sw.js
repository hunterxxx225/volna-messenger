const BASE = self.registration.scope;
const CACHE = 'volna-v9';
const SHELL = [
  BASE,
  BASE + 'style.css',
  BASE + 'v2.css',
  BASE + 'v3.css',
  BASE + 'v4.css',
  BASE + 'app.js',
  BASE + 'v2.js',
  BASE + 'v3.js',
  BASE + 'cloud.js',
  BASE + 'native.js',
  BASE + 'icon-192.png',
  BASE + 'icon-512.png',
  BASE + 'manifest.webmanifest'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('api/') !== -1) return;
  if (url.pathname.endsWith('version.json')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(BASE, copy));
        return res;
      }).catch(() => caches.match(BASE))
    );
    return;
  }

  event.respondWith(
    fetch(req).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(req, copy));
      return res;
    }).catch(() => caches.match(req))
  );
});


// ---------- push-уведомления ----------
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data.json(); } catch (e) { data = { body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'Волна';
  const body = data.body || 'Новое сообщение';
  event.waitUntil(self.registration.showNotification(title, {
    body,
    tag: data.tag || 'volna',
    icon: BASE + 'icon-192.png',
    badge: BASE + 'icon-192.png',
    data: { chatId: data.chatId || null }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const chatId = event.notification.data && event.notification.data.chatId;
  const url = BASE + (chatId ? '#chat=' + chatId : '');
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if ('focus' in c) {
          c.focus();
          if (chatId && c.postMessage) c.postMessage({ type: 'open-chat', chatId });
          return;
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
