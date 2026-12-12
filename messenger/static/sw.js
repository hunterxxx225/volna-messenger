const BASE = self.registration.scope;
const CACHE = 'volna-v4';
const SHELL = [
  BASE,
  BASE + 'style.css',
  BASE + 'app.js',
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
