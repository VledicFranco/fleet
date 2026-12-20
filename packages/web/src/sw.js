// The service worker that makes Fleet installable: it keeps the app shell so the installed app opens even while the
// hub is unreachable (the app then says "Can't reach the hub" and retries). Network first, always; /api/ and the
// sockets are never touched.
const VERSION = '__FLEET_BUILD__';
const CACHE = `fleet-shell-${VERSION}`;
const SHELL = ['/', '/app.js', '/app.css', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];
/** A sleeping computer behind Tailscale drops packets: how long the shell waits for a response to start. */
const RESPONSE_START_TIMEOUT_MS = 5000;

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the HTTP cache, so a new worker never stores the previous build's bundle.
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
  // Chromium hands a request of a page that is being left to this worker and drops it, even one the fetch handler ignores:
  // the measure's last report was lost on every reload. A static route sends /api/ past the worker. Browsers without
  // them keep the handler below.
  // Last, so whatever it does the shell is kept.
  if (event.addRoutes) event.waitUntil(event.addRoutes({ condition: { urlPattern: new URLPattern({ pathname: '/api/*' }) }, source: 'network' }).catch(() => undefined));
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
  // ignoreSearch: the page asks for /app.js?v=<its content>, kept here as /app.js.
  const cached = () => caches.match(req.mode === 'navigate' ? '/' : req, { cacheName: CACHE, ignoreSearch: true });
  // The page and the files it needs to render wait a bounded time for the response to start, then use the cache. Only
  // the start is timed: a slow but flowing download (app.js on a phone) is never cut. Other files have no fallback.
  const shell = req.mode === 'navigate' || SHELL.includes(url.pathname);
  event.respondWith((async () => {
    const ac = shell ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), RESPONSE_START_TIMEOUT_MS) : null;
    let res;
    try { res = await fetch(req, ac ? { signal: ac.signal } : undefined); }
    catch { return (await cached()) ?? Response.error(); }
    finally { if (timer) clearTimeout(timer); }
    // A proxy in front of a stopped hub (tailscale serve) answers 502-504: the shell still opens and says so.
    if (res.status >= 502 && res.status <= 504) return (await cached()) ?? res;
    return res;
  })());
});
