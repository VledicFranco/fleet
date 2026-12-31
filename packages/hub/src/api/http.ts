// HTTP plumbing the API shares: reading a JSON body (at most 1 MiB, Lysica's pictures and recordings 24 MiB, a picture for a session 15 MiB) or the exact bytes of one,
// serving the built web UI's static files, and stopping the server without cutting a response being sent.
import type http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from '../errors.ts';

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
/** The page, the service worker and the manifest decide which build runs: never served from a stale HTTP cache. */
const ALWAYS_FRESH = new Set(['index.html', 'sw.js', 'manifest.webmanifest']);

export const MAX_BODY = 1 << 20;
export const MAX_MEDIA_BODY = 24 << 20;
/** One picture in base64 (PICTURE_MAX), and the JSON around it; a little more, so that one that is a little too large is told so. */
export const MAX_PICTURE_BODY = 15 << 20;

export function readJson(req: http.IncomingMessage, limit = MAX_BODY): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      // Taken out of the list, which lives as long as the request: a picture's can wait for minutes (pictures.ts).
      try { const v = JSON.parse(Buffer.concat(chunks.splice(0)).toString('utf8')); resolve(v && typeof v === 'object' ? v : {}); } catch { reject(new HttpError(400, 'invalid JSON')); }
    });
    req.on('error', reject);
  });
}

/** The body's exact bytes, at most `limit` (at most MAX_BODY). One past it is read to its end and not kept, so its sender gets the 413. */
export function readRaw(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let size = 0;
    let chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= limit) chunks.push(c); else chunks = [];
      if (size > MAX_BODY) { reject(new HttpError(413, 'body too large')); req.destroy(); }
    });
    req.on('end', () => { if (size > limit) reject(new HttpError(413, 'body too large')); else resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

/**
 * `replaced`: another hub has the port (ADR-006), so this one's files are the build before's. Never cached: the page may
 * be the new hub's, and would be given this bundle under its own bundle's name until the cache lets go.
 */
export function serveStatic(dir: string, pathname: string, res: http.ServerResponse, replaced = false): void {
  const safe = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = path.join(dir, safe);
  if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // A missing file (a removed sw.js, an old bundle name) is a 404, never the page: a browser must be able to tell
    // that a service worker is gone, or it keeps the old one forever.
    if (path.extname(safe)) { res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end('not found'); return; }
    file = path.join(dir, 'index.html');
  }
  if (!fs.existsSync(file)) { res.writeHead(503, { 'content-type': 'text/plain' }).end('web UI not built: run `npm run build:web`'); return; }
  const fresh = replaced || (path.dirname(file) === dir && ALWAYS_FRESH.has(path.basename(file)));
  // Only the page's own code runs: what a plugin, an agent or a message wrote is never a script here (ADR-017 §6).
  // Never in a frame: without a password a page on another port of this computer (the same site to the cookie) could
  // frame the fleet under a decoy and have the owner click through it (ADR-013).
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': fresh ? 'no-store' : 'max-age=300', 'x-frame-options': 'DENY', 'content-security-policy': "script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
  // The file can vanish mid-read (a rebuild of packages/web/dist): end this response, keep the hub up.
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

const sending = new WeakMap<http.Server, Set<http.ServerResponse>>();

/**
 * Keeps count of the responses `server` is sending, for closeServer: also those on connections handed in with
 * `server.emit('connection')` (the keeper's, ADR-006), which Node does not track, so its close() would not wait for them.
 */
export function countResponses(server: http.Server): void {
  const set = new Set<http.ServerResponse>();
  sending.set(server, set);
  server.prependListener('request', (_req: http.IncomingMessage, res: http.ServerResponse) => {
    set.add(res);
    res.on('close', () => set.delete(res));
  });
}

/**
 * Stops `server` without cutting a response already being sent (app.js to a phone on a slow link, when the keeper
 * stops a hub): no new connections; a request still arriving on an open one is answered with `connection: close`;
 * idle connections are closed now, and busy ones as soon as their response ends (Node itself closes idle ones only
 * once, at close()). Done once every response counted by countResponses has ended (and Node's own connections are
 * closed), or after `graceMs`, when what is left is cut. A handed-in connection left idle ends with the process.
 */
export function closeServer(server: http.Server, graceMs: number): Promise<void> {
  server.prependListener('request', (_req: http.IncomingMessage, res: http.ServerResponse) => { res.setHeader('connection', 'close'); });
  const busy = sending.get(server);
  return new Promise((resolve) => {
    let closed = false;
    const check = () => { if (closed && !busy?.size) done(); };
    const sweeper = setInterval(() => { server.closeIdleConnections(); check(); }, 50);
    const done = () => { clearInterval(sweeper); clearTimeout(t); resolve(); };
    const t = setTimeout(() => { server.closeAllConnections(); for (const res of busy ?? []) res.destroy(); done(); }, graceMs);
    server.close(() => { closed = true; check(); });
    server.closeIdleConnections();
  });
}
