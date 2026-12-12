import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { serveStatic } from './http.ts';

async function withDist(fn: (base: string) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-web-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html>');
  fs.writeFileSync(path.join(dir, 'app.js'), 'export {};');
  fs.writeFileSync(path.join(dir, 'sw.js'), 'self;');
  fs.writeFileSync(path.join(dir, 'manifest.webmanifest'), '{"name":"Fleet"}');
  fs.mkdirSync(path.join(dir, 'icons'));
  fs.writeFileSync(path.join(dir, 'icons', 'icon-192.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.mkdirSync(path.join(dir, 'nested'));
  fs.writeFileSync(path.join(dir, 'nested', 'sw.js'), 'self;');
  const server = http.createServer((req, res) => serveStatic(dir, new URL(req.url ?? '/', 'http://x').pathname, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try { await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the manifest is served as application/manifest+json, and it, the worker and the page are never cached', async () => {
  await withDist(async (base) => {
    const m = await fetch(`${base}/manifest.webmanifest`);
    assert.equal(m.headers.get('content-type'), 'application/manifest+json');
    assert.equal(m.headers.get('cache-control'), 'no-store');
    const sw = await fetch(`${base}/sw.js`);
    assert.equal(sw.headers.get('content-type'), 'text/javascript');
    assert.equal(sw.headers.get('cache-control'), 'no-store');
    assert.equal((await fetch(`${base}/`)).headers.get('cache-control'), 'no-store');
  });
});

test('bundles and icons keep their short cache; a same-named file deeper down is not the worker', async () => {
  await withDist(async (base) => {
    assert.equal((await fetch(`${base}/app.js`)).headers.get('cache-control'), 'max-age=300');
    const icon = await fetch(`${base}/icons/icon-192.png`);
    assert.equal(icon.headers.get('content-type'), 'image/png');
    assert.equal(icon.headers.get('cache-control'), 'max-age=300');
    assert.equal((await fetch(`${base}/nested/sw.js`)).headers.get('cache-control'), 'max-age=300');
  });
});

test('a missing file is a 404, never the page, so a removed service worker can be noticed and dropped', async () => {
  await withDist(async (base) => {
    for (const p of ['/gone.js', '/icons/nope.png', '/old.webmanifest']) {
      const r = await fetch(`${base}${p}`);
      assert.equal(r.status, 404, p);
      assert.equal(r.headers.get('content-type'), 'text/plain');
    }
  });
});

test('an unknown path or one that climbs out of the folder gets the page', async () => {
  await withDist(async (base) => {
    for (const p of ['/sessions/abc', '/..%2f..%2fetc%2fpasswd']) {
      const r = await fetch(`${base}${p}`);
      assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8');
      assert.equal(await r.text(), '<!doctype html>');
    }
  });
});
