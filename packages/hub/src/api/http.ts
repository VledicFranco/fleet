// HTTP plumbing the API shares: reading a JSON body (at most 1 MiB, Lysica's pictures and recordings 24 MiB) and
// serving the built web UI's static files.
import type http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from '../errors.ts';

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
/** The page, the service worker and the manifest decide which build runs: never served from a stale HTTP cache. */
const ALWAYS_FRESH = new Set(['index.html', 'sw.js', 'manifest.webmanifest']);

export const MAX_BODY = 1 << 20;
export const MAX_MEDIA_BODY = 24 << 20;

export function readJson(req: http.IncomingMessage, limit = MAX_BODY): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(v && typeof v === 'object' ? v : {}); } catch { reject(new HttpError(400, 'invalid JSON')); }
    });
    req.on('error', reject);
  });
}

export function serveStatic(dir: string, pathname: string, res: http.ServerResponse): void {
  const safe = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = path.join(dir, safe);
  if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // A missing file (a removed sw.js, an old bundle name) is a 404, never the page: a browser must be able to tell
    // that a service worker is gone, or it keeps the old one forever.
    if (path.extname(safe)) { res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end('not found'); return; }
    file = path.join(dir, 'index.html');
  }
  if (!fs.existsSync(file)) { res.writeHead(503, { 'content-type': 'text/plain' }).end('web UI not built: run `npm run build:web`'); return; }
  const fresh = path.dirname(file) === dir && ALWAYS_FRESH.has(path.basename(file));
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': fresh ? 'no-store' : 'max-age=300' });
  // The file can vanish mid-read (a rebuild of packages/web/dist): end this response, keep the hub up.
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

/**
 * Stops `server` without cutting a response already being sent (app.js to a phone on a slow link, when the keeper
 * stops the hub a release replaced): no new connections; a request still arriving on an open one is answered with
 * `connection: close`; idle connections are closed now, and busy ones as soon as their response ends (Node itself
 * closes idle ones only once, at close()); whatever is left after `graceMs` is cut.
 */
export function closeServer(server: http.Server, graceMs: number): Promise<void> {
  server.prependListener('request', (_req: http.IncomingMessage, res: http.ServerResponse) => { res.setHeader('connection', 'close'); });
  return new Promise((resolve) => {
    const sweeper = setInterval(() => server.closeIdleConnections(), 50);
    const done = () => { clearInterval(sweeper); clearTimeout(t); resolve(); };
    const t = setTimeout(() => { server.closeAllConnections(); done(); }, graceMs);
    server.close(done);
    server.closeIdleConnections();
  });
}

