// The service worker that makes Fleet installable: it keeps the app shell so the installed app opens even while the
// hub is unreachable (the app then says "Can't reach the hub" and retries). Network first, always; /api/ and the
// sockets are never touched.
const VERSION = '__FLEET_BUILD__';
const CACHE = `fleet-shell-${VERSION}`;
const SHELL = ['/', '/app.js', '/app.css', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];
const NAVIGATE_TIMEOUT_MS = 5000;

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the HTTP cache, so a new worker never stores the previous build's bundle.
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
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
  const cached = () => caches.match(req.mode === 'navigate' ? '/' : req, { cacheName: CACHE });
  // A sleeping computer behind Tailscale drops packets: a page load waits at most this long before the cached shell.
  const signal = req.mode === 'navigate' ? AbortSignal.timeout(NAVIGATE_TIMEOUT_MS) : undefined;
  event.respondWith((async () => {
    let res;
    try { res = await fetch(req, { signal }); } catch { return (await cached()) ?? Response.error(); }
    // A proxy in front of a stopped hub (tailscale serve) answers 502-504: the shell still opens and says so.
    if (res.status >= 502 && res.status <= 504) return (await cached()) ?? res;
    return res;
  })());
});
