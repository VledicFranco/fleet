// The service worker that makes Fleet installable: it keeps the app shell so the installed app opens even while the
// hub is unreachable (it then shows itself disconnected). Network first, always; /api/ and the sockets are never touched.
const VERSION = '__FLEET_BUILD__';
const CACHE = `fleet-shell-${VERSION}`;
const SHELL = ['/', '/app.js', '/app.css', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('fleet-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) return;
  event.respondWith(
    fetch(req).catch(async () => (await caches.match(req.mode === 'navigate' ? '/' : req, { cacheName: CACHE })) ?? Response.error()),
  );
});
