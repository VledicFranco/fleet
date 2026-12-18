// The page's door without a password (ADR-013), on a real hub and server: a JSON POST /api/login gives the owner's
// cookie, and that cookie (or a token) is the only way to be the owner. Since the cookie is free, a browser's request
// must be the hub's own page: a Host the hub answers to (DNS rebinding), an Origin matching it (another port on the
// same computer is the same site to the cookie), a JSON write (no form); a made-up bearer does not skip that, a real
// one is not a browser and is not checked. There is no logout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { loadSecrets } from '../auth/index.ts';
import { world } from './world.testkit.ts';

const JSON_TYPE = { 'content-type': 'application/json' };

/** One request with exactly these headers (fetch would not let a test set Host). */
function call(port: number, method: string, p: string, headers: Record<string, string>, body?: string): Promise<{ status: number; setCookie: string; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...headers, ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }) } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, setCookie: String(res.headers['set-cookie'] ?? ''), body: text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

const opens = (port: number, headers: Record<string, string>) => new Promise<boolean>((r) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
  ws.once('open', () => { ws.close(); r(true); });
  ws.once('error', () => r(false));
});

test('the page opens without a password: a JSON login gives the owner\'s cookie, and nothing else is the owner', async () => {
  const w = await world();
  try {
    const port = (w.server.address() as AddressInfo).port;
    const host = `127.0.0.1:${port}`;
    assert.equal((await call(port, 'GET', '/api/me', { host })).status, 401, 'no credential, no owner');

    const login = await call(port, 'POST', '/api/login', { host, origin: `http://${host}`, ...JSON_TYPE }, '{}');
    assert.equal(login.status, 200);
    assert.match(login.setCookie, /^fleet_session=[^;]+;/);
    assert.match(login.setCookie, /HttpOnly/);
    assert.match(login.setCookie, /SameSite=Strict/);
    const cookie = login.setCookie.split(';')[0];
    assert.equal((await call(port, 'GET', '/api/me', { host, cookie })).status, 200);
    // An old page may still send its password: it is ignored, not refused.
    assert.equal((await call(port, 'POST', '/api/login', { host, ...JSON_TYPE }, '{"password":"anything"}')).status, 200);
    assert.equal((await call(port, 'GET', '/api/me', { host, cookie: 'fleet_session=eyJzdWIiOiJvd25lciJ9.forged' })).status, 401, 'a forged cookie is no one');
    assert.equal((await call(port, 'POST', '/api/logout', { host, cookie, ...JSON_TYPE }, '{}')).status, 404, 'no logout');

    assert.equal(await opens(port, { cookie, origin: `http://${host}` }), true);
    assert.equal(await opens(port, { cookie, origin: 'http://evil.example' }), false, 'another site\'s page cannot open the socket');
    assert.equal(await opens(port, {}), false, 'no cookie, no socket');
  } finally { await w.done(); }
});

test('DNS rebinding: a page calling the hub by its own name gets no cookie, no answer and no socket', async () => {
  const w = await world();
  try {
    const port = (w.server.address() as AddressInfo).port;
    const evil = `evil.example:${port}`;
    const login = await call(port, 'POST', '/api/login', { host: evil, origin: `http://${evil}`, ...JSON_TYPE }, '{}');
    assert.deepEqual([login.status, login.setCookie], [403, ''], 'no cookie for a name the hub does not answer to');
    assert.match(login.body, /FLEET_HUB_ALLOWED_HOSTS/);
    // A cookie got another way (the owner's own, replayed through the rebound name) does not work there either.
    const cookie = (await call(port, 'POST', '/api/login', { host: `127.0.0.1:${port}`, ...JSON_TYPE }, '{}')).setCookie.split(';')[0];
    assert.equal((await call(port, 'GET', '/api/vault', { host: evil, cookie })).status, 403);
    assert.equal((await call(port, 'GET', '/api/me', { host: evil, cookie, authorization: 'Bearer made-up' })).status, 403, 'a made-up bearer does not skip the check');
    assert.equal(await opens(port, { host: evil, origin: `http://${evil}`, cookie }), false);
    // The names the hub does answer to.
    for (const host of [`localhost:${port}`, `[::1]:${port}`, 'mybox.tail1234.ts.net']) {
      assert.equal((await call(port, 'GET', '/api/me', { host, cookie })).status, 200, host);
    }
    // A real token is not a browser's: scripts and the supervisor's MCP server may call the hub by any name.
    const { ownerToken } = loadSecrets(w.dir, { FLEET_NODE_TOKEN: 'node-token' }).secrets;
    assert.equal((await call(port, 'GET', '/api/me', { host: 'hub:7300', authorization: `Bearer ${ownerToken}` })).status, 200);
  } finally { await w.done(); }
});

test('another origin on the same computer (the same site to the cookie) cannot act with it, nor can a form', async () => {
  const w = await world();
  try {
    const port = (w.server.address() as AddressInfo).port;
    const host = `127.0.0.1:${port}`;
    const cookie = (await call(port, 'POST', '/api/login', { host, ...JSON_TYPE }, '{}')).setCookie.split(';')[0];
    const other = await call(port, 'POST', '/api/sessions/s-x/prompt', { host, cookie, origin: 'http://127.0.0.1:3000', ...JSON_TYPE }, '{"text":"hi"}');
    assert.equal(other.status, 403, 'a dev server\'s page on another port');
    assert.match(other.body, /another origin/);
    assert.equal((await call(port, 'POST', '/api/sessions/s-x/prompt', { host, cookie, origin: 'null', ...JSON_TYPE }, '{}')).status, 403, 'a sandboxed page');
    const form = await call(port, 'POST', '/api/sessions/s-x/prompt', { host, cookie, 'content-type': 'text/plain' }, '{"text":"hi"}');
    assert.equal(form.status, 403, 'a form post (text/plain, no preflight)');
    assert.match(form.body, /JSON/);
    assert.equal((await call(port, 'POST', '/api/login', { host, 'content-type': 'application/x-www-form-urlencoded' }, 'a=b')).status, 403, 'nor a form login');
  } finally { await w.done(); }
});
