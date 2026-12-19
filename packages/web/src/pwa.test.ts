import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError, authAfterFailedCheck, get } from './data/index.ts';

const at = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
const manifest = JSON.parse(fs.readFileSync(at('./manifest.webmanifest'), 'utf8'));

/** A PNG's width and height, from its IHDR chunk. */
function pngSize(file: string): string {
  const b = fs.readFileSync(file);
  assert.equal(b.subarray(1, 4).toString('latin1'), 'PNG', `${file} is not a PNG`);
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
}

test('the manifest meets Chrome\'s install criteria: names, start URL, standalone, 192 and 512 icons', () => {
  assert.ok(manifest.name && manifest.short_name);
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.ok(['standalone', 'fullscreen', 'minimal-ui'].includes(manifest.display));
  const sizes = manifest.icons.filter((i: { purpose: string }) => i.purpose === 'any').map((i: { sizes: string }) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
  assert.ok(manifest.icons.some((i: { purpose: string }) => i.purpose === 'maskable'));
});

test('every icon the manifest names exists, is a PNG, and has the size it claims', () => {
  for (const icon of manifest.icons) {
    assert.match(icon.src, /^\/icons\/[a-z0-9-]+\.png$/);
    assert.equal(pngSize(at(`../assets${icon.src}`)), icon.sizes, icon.src);
  }
  assert.equal(pngSize(at('../assets/icons/apple-touch-icon.png')), '180x180');
});

test('the icon PNGs were rendered from the current icon.svg (npm --workspace @fleet/web run icons)', () => {
  const svg = crypto.createHash('sha256').update(fs.readFileSync(at('../assets/icons/icon.svg'), 'utf8')).digest('hex');
  assert.equal(fs.readFileSync(at('../assets/icons/rendered-from.sha256'), 'utf8').trim(), svg);
});

test('only a 401 asks the hub for a new cookie; a 403 is the hub refusing this page; no answer, or a proxy answering for a hub that is down, is unreachable', () => {
  assert.equal(authAfterFailedCheck(new ApiError(401, 'not logged in', null)), 'out');
  assert.equal(authAfterFailedCheck(new ApiError(403, 'this hub does not answer to desktop', { error: 'this hub does not answer to desktop', refused: true })), 'refused');
  assert.equal(authAfterFailedCheck(new ApiError(403, 'only the owner can do this', { error: 'only the owner can do this' })), 'unreachable', 'any other 403 of the hub, or a proxy\'s JSON one');
  assert.equal(authAfterFailedCheck(new ApiError(403, '403 Forbidden', '<html>blocked</html>')), 'unreachable', 'a proxy\'s page, not the hub');
  for (const status of [500, 502, 503, 504]) assert.equal(authAfterFailedCheck(new ApiError(status, 'Bad Gateway', null)), 'unreachable', String(status));
  assert.equal(authAfterFailedCheck(new TypeError('Failed to fetch')), 'unreachable');
  assert.equal(authAfterFailedCheck(new DOMException('signal timed out', 'TimeoutError')), 'unreachable');
});

test('a check that hangs gives up: /api/me through get() rejects once its timeout signal fires', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((_u: unknown, init?: RequestInit) => new Promise((_r, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
  })) as typeof fetch;
  try {
    const e = await get('/api/me', AbortSignal.timeout(20)).then(() => null, (err: unknown) => err);
    assert.equal(authAfterFailedCheck(e), 'unreachable');
  } finally { globalThis.fetch = realFetch; }
});

test('the page links the manifest and the icons it uses, and the worker carries the build marker', () => {
  const html = fs.readFileSync(at('./index.html'), 'utf8');
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/);
  for (const m of html.matchAll(/href="\/icons\/([^"]+)"/g)) assert.ok(fs.existsSync(at(`../assets/icons/${m[1]}`)), m[1]);
  const sw = fs.readFileSync(at('./sw.js'), 'utf8');
  assert.ok(sw.includes("'__FLEET_BUILD__'"), 'build.mjs replaces this marker so each build installs a fresh worker');
  assert.match(sw, /startsWith\('\/api\/'\)/, 'the worker never answers for the API');
});

test('the hub reads the build id from build.json, and says none for a missing, unreadable or malformed one', async () => {
  const { webBuildId } = await import('./index.ts');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-web-build-'));
  try {
    assert.equal(webBuildId(dir), null, 'no build');
    fs.writeFileSync(path.join(dir, 'build.json'), JSON.stringify({ id: 'a1b2c3d4e5f6' }));
    assert.equal(webBuildId(dir), 'a1b2c3d4e5f6');
    fs.writeFileSync(path.join(dir, 'build.json'), JSON.stringify({ id: '<script>' }));
    assert.equal(webBuildId(dir), null);
    fs.writeFileSync(path.join(dir, 'build.json'), '{');
    assert.equal(webBuildId(dir), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

