// How a plugin reaches out: the fetch held to its hosts, the stand-in for tests, and a child process with nothing of the
// hub's: no environment, no file but the release's, nothing it can write.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import inspector from 'node:inspector';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { bareEnv, childFlags, runChild, standInChild } from './child.ts';
import { TooLarge } from '@fleet/plugin-kit';
import { reach, UPSTREAM_HEADER } from './reach.ts';
import { until } from './host.testkit.ts';

/** A real child starts a Node of its own: this only ends a hang, far past what the busiest computer needs. */
const HANG_MS = 120_000;

const said: string[] = [];
const server = http.createServer((req, res) => {
  const to = String(req.headers[UPSTREAM_HEADER]);
  if (req.url?.startsWith('/child/said')) { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { said.push(`${to} ${b}`); res.end('{}'); }); return; }
  if (req.url?.startsWith('/child')) { res.write('{"a":1}\n{"a"'); setTimeout(() => res.end(':2}\n')); return; }
  if (req.url === '/big') { const part = Buffer.alloc(1 << 20); for (let i = 0; i < 9; i++) res.write(part); res.end(); return; }
  if (req.url === '/moved') { res.writeHead(302, { location: 'https://elsewhere.example/' }); res.end(); return; }
  res.end(`${req.method} ${to} ${req.url} ${req.headers.authorization}`);
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const upstream = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => { server.closeAllConnections(); server.close(); });

test('only https, only the manifest\'s hosts, no other port, no redirect followed, no endless answer', async () => {
  const go = reach(['api.thing.example', '*.many.example'], new AbortController().signal, upstream);
  assert.equal(await (await go('https://api.thing.example/a?b=1', { method: 'POST', headers: { authorization: 'Bearer x' }, body: '{}' })).text(), 'POST https://api.thing.example /a?b=1 Bearer x');
  assert.equal((await go('https://a.many.example/')).status, 200);
  for (const bad of ['http://api.thing.example/', 'https://thing.example/', 'https://many.example/', 'https://api.thing.example:8443/', `https://u:p${'@'}api.thing.example/`, 'https://api.thing.example.evil.example/', 'file:///etc/passwd', 'x']) await assert.rejects(go(bad), /does not name/, bad);
  const moved = await go('https://api.thing.example/moved');
  assert.deepEqual([moved.status, moved.headers.get('location')], [302, 'https://elsewhere.example/']);
  await assert.rejects(go('https://api.thing.example/big'), TooLarge);
});

test('a call that is over reaches nothing', async () => {
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(reach(['a.example'], stop.signal, upstream)('https://a.example/'));
});

test('the stand-in speaks for a child, line by line, and is told what the plugin says', async () => {
  const got: unknown[] = [];
  await new Promise<void>((done) => {
    const c = standInChild(new URL('file:///x/packages/plugin-x/src/adapter/link.ts'), { message: (m) => { got.push(m); if (got.length === 1) c.send({ hi: 1 }); }, exit: done }, upstream);
  });
  assert.deepEqual(got, [{ a: 1 }, { a: 2 }]);
  await until('it said so', () => said.length);
  assert.deepEqual(said, ['child:plugin-x/src/adapter/link.ts {"hi":1}']);
});

test('a child\'s environment holds nothing of Fleet\'s or of a login', () => {
  assert.deepEqual(bareEnv({ PATH: 'p', Path: 'q', FLEET_OWNER_TOKEN: 'x', GEMINI_API_KEY: 'x', ANTHROPIC_API_KEY: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'x', HOME: '/h', NODE_OPTIONS: '--import evil', https_proxy: 'y' }), { PATH: 'p', Path: 'q', https_proxy: 'y' });
  assert.ok(!childFlags('/r', () => false).some((f) => /write|child|worker|addons/.test(f)));
});

// Inside the packages, where a plugin's adapter would be: nothing else can be read by it.
const entry = path.join(import.meta.dirname, 'child.testkit.ts');
test('a real child reads the release, and cannot read another file, write, start a process or see the environment', { timeout: HANG_MS }, async () => {
  process.env.FLEET_TEST_SECRET = 'hidden';
  const logs: string[] = [];
  const got = await new Promise<Record<string, unknown>>((done, no) => {
    const c = runChild(pathToFileURL(entry), { message: (m) => { const x = m as Record<string, unknown>; if (x.ready) c.send({ try: fs.realpathSync(process.execPath) }); else { done(x); c.kill(); } }, exit: () => no(new Error('it ended by itself')) }, (l) => logs.push(l));
  });
  delete process.env.FLEET_TEST_SECRET;
  assert.deepEqual(got, { release: true, other: 'ERR_ACCESS_DENIED', write: 'ERR_ACCESS_DENIED', spawn: 'ERR_ACCESS_DENIED', secret: null });
  assert.deepEqual(logs, [], 'an end that was asked for is not news');
});

// Windows has no such signal.
test('a child cannot open the hub\'s debugger by a signal', { timeout: HANG_MS, skip: process.platform === 'win32' }, async () => {
  await new Promise<void>((done, no) => {
    const c = runChild(pathToFileURL(entry), { message: (m) => { if ((m as { ready?: boolean }).ready) c.send({ signal: true }); else { c.kill(); done(); } }, exit: () => no(new Error('it ended by itself')) }, () => undefined);
  });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(inspector.url(), undefined);
});

test('a child that dies is told once', { timeout: HANG_MS }, async () => {
  const logs: string[] = [];
  let ends = 0;
  await new Promise<void>((done) => { const c = runChild(pathToFileURL(entry), { message: (m) => { if ((m as { ready?: boolean }).ready) c.send({ die: true }); }, exit: () => { ends++; done(); } }, (l) => logs.push(l)); });
  assert.deepEqual([ends, logs], [1, ['its process ended (exit 3)']]);
});
