import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { closeServer, countResponses, serveStatic } from './http.ts';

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

test('the page is never shown in a frame (no password: another port of this computer is the same site, ADR-013)', async () => {
  await withDist(async (base) => {
    for (const p of ['/', '/sw.js', '/manifest.webmanifest']) {
      const r = await fetch(`${base}${p}`);
      assert.equal(r.headers.get('x-frame-options'), 'DENY', p);
      assert.equal(r.headers.get('content-security-policy'), "script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'", p);
    }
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

/**
 * Time a busy computer cannot make pass sooner: looks 20 ms apart, and what came late rings once. What is late by seconds
 * on a quiet computer still counts hundreds.
 */
function clock() {
  let n = 0;
  const t = setInterval(() => { n++; }, 20);
  return { now: () => n, stop: () => clearInterval(t) };
}

/** The longest time between two of these moments, in looks. A busy computer makes a download longer; a stop that blocks it, or ends late, makes one long gap. */
const longestGap = (at: number[]) => Math.max(...at.slice(1).map((t, i) => t - at[i]));

test('a stopping hub lets a response being sent finish, closes idle connections at once, and cuts only past its grace', async () => {
  let at: number[] = [];
  const { now, stop } = clock();
  const server = http.createServer((req, res) => {
    at = [now()];
    // A slow download: ten chunks, 60 ms apart (or 400 ms apart for /slowest).
    const gap = req.url === '/slowest' ? 400 : 60;
    res.writeHead(200, { 'content-type': 'text/plain' });
    let n = 0;
    const t = setInterval(() => { at.push(now()); res.write(`chunk ${n}\n`); if (++n === 10) { clearInterval(t); res.end(); } }, gap);
    res.on('close', () => clearInterval(t));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const agent = new http.Agent({ keepAlive: true });
  const fetchAll = (p: string) => new Promise<{ body: string; complete: boolean }>((resolve) => {
    http.get({ host: '127.0.0.1', port, path: p, agent }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ body, complete: res.complete }));
      res.on('aborted', () => resolve({ body, complete: false }));
      res.on('error', () => resolve({ body, complete: false }));
    }).on('error', () => resolve({ body: '', complete: false }));
  });
  try {
    await fetchAll('/warm'); // leaves an idle kept-alive connection behind
    const slow = fetchAll('/slow');
    await once(server, 'request');
    await closeServer(server, 60_000); // a busy computer took over 3 s to send it
    at.push(now());
    const got = await slow;
    assert.equal(got.complete, true, 'the download that had started finished');
    assert.equal(got.body.split('\n').filter(Boolean).length, 10);
    assert.ok(longestGap(at) < 70, `it went on, and the hub closed once it ended, not at the grace: the idle connection did not hold it (longest gap ${longestGap(at)} looks)`);
  } finally { agent.destroy(); stop(); }
  // Past its grace, what is left is cut.
  const server2 = http.createServer((_req, res) => { res.writeHead(200); const t = setInterval(() => res.write('x'), 400); res.on('close', () => clearInterval(t)); });
  await new Promise<void>((r) => server2.listen(0, '127.0.0.1', r));
  const port2 = (server2.address() as AddressInfo).port;
  const hung = new Promise<boolean>((resolve) => { http.get({ host: '127.0.0.1', port: port2, path: '/', agent: false }, (res) => { res.on('data', () => undefined); res.on('end', () => resolve(res.complete)); res.on('error', () => resolve(false)); res.on('aborted', () => resolve(false)); }).on('error', () => resolve(false)); });
  await once(server2, 'request');
  const waited = clock();
  try { await closeServer(server2, 500); } finally { waited.stop(); }
  assert.ok(waited.now() < 75, `resolved at its grace, not later (${waited.now()} looks)`);
  assert.equal(await hung, false, 'cut');
});

test('a request arriving on an open connection while the hub stops is answered, and told to close the connection', async () => {
  const net = await import('node:net');
  const server = http.createServer((req, res) => {
    if (req.url === '/slow') { res.writeHead(200, { 'content-length': '4' }); setTimeout(() => res.end('slow'), 300); return; }
    res.writeHead(200, { 'content-length': '5' }); res.end('after');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const socket = net.connect((server.address() as AddressInfo).port, '127.0.0.1');
  let raw = '';
  socket.on('data', (c) => { raw += c; });
  const ended = new Promise<void>((r) => socket.on('close', () => r()));
  socket.write('GET /slow HTTP/1.1\r\nhost: x\r\n\r\n');
  await once(server, 'request');
  const closed = closeServer(server, 3000);
  socket.write('GET /after HTTP/1.1\r\nhost: x\r\n\r\n'); // pipelined on the same connection, after the stop began
  await Promise.all([closed, ended]);
  const [first, second] = raw.split(/(?=HTTP\/1\.1 )/);
  assert.match(first ?? '', /200 OK[\s\S]*\r\n\r\nslow$/);
  assert.match(second ?? '', /^HTTP\/1\.1 200 OK/, raw);
  assert.match(second ?? '', /\r\nconnection: close\r\n/i, 'the client learns not to send more on it');
  assert.match(second ?? '', /\r\n\r\nafter$/);
});

test('a download on a connection handed in by the keeper (which Node does not track) is waited for too', async () => {
  const net = await import('node:net');
  // As the hub under fleet-keeper: it listens on a private port, and the public port's connections are handed in.
  let at: number[] = [];
  const { now, stop } = clock();
  const server = http.createServer((_req, res) => {
    at = [now()];
    res.writeHead(200, { 'content-type': 'text/plain' });
    let n = 0;
    const t = setInterval(() => { at.push(now()); res.write(`chunk ${n}\n`); if (++n === 8) { clearInterval(t); res.end(); } }, 60);
    res.on('close', () => clearInterval(t));
  });
  countResponses(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  // (The keeper pauses each connection and sends it over IPC, where it arrives flowing; here it is handed straight over.)
  const front = net.createServer((socket) => server.emit('connection', socket));
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  try {
    const got = new Promise<{ body: string; complete: boolean }>((resolve) => {
      http.get({ host: '127.0.0.1', port: (front.address() as AddressInfo).port, path: '/', agent: false }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve({ body, complete: res.complete }));
        res.on('aborted', () => resolve({ body, complete: false }));
        res.on('error', () => resolve({ body, complete: false }));
      }).on('error', () => resolve({ body: '', complete: false }));
    });
    await once(server, 'request');
    const t0 = Date.now();
    await closeServer(server, 60_000);
    at.push(now());
    const took = Date.now() - t0;
    const { body, complete } = await got;
    assert.equal(complete, true, `the handed-in download finished before the stop was done (${took} ms)`);
    assert.equal(body.split('\n').filter(Boolean).length, 8);
    assert.ok(took > 150, `waited for it (${took} ms)`);
    assert.ok(longestGap(at) < 70, `and not for the grace (longest gap ${longestGap(at)} looks)`);
  } finally { front.close(); stop(); }
});

