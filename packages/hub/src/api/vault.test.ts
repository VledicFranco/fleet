import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SessionInfo } from '@fleet/protocol';
import { Vault } from '@fleet/vault';
import { loadSecrets } from '../auth/index.ts';
import { SessionGrants } from '../vault/index.ts';
import { owner, sleep, world } from './world.testkit.ts';

const VALUE = 'ghp_known-test-value-7f3a9c';
const CLOSED_VALUE = 'closed-test-value-41b2';

/** A hub with a vault on its data dir, and the stand-in node `n1` (one account, a2). */
async function vaultWorld(spawned: Partial<SessionInfo> = {}) {
  let grants: SessionGrants | null = null;
  let vault: Vault | null = null;
  const w = await world(undefined, null, (hub, db, dir) => {
    vault = new Vault(dir, crypto.randomBytes(32));
    grants = new SessionGrants(hub, db.grants);
    grants.start();
    return { vault, key: 'file', grants };
  });
  const t = new Date().toISOString();
  const result: SessionInfo = { id: 's-n1', nodeId: 'n1', accountId: 'a2', name: 'w', cwd: '/w', role: 'worker', state: 'idle', createdAt: t, updatedAt: t, cols: 80, rows: 24, autoRotate: false, grant: 'observe', ...spawned };
  const node = await w.node('idle', { accounts: [{ id: 'a2', status: 'ready' }], results: { 'session.spawn': result } });
  const { base, cookie } = await owner(w);
  const { password, apiToken } = loadSecrets(w.dir, {}).secrets;
  const call = async (method: string, p: string, o: { auth?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (o.auth === undefined) headers.cookie = cookie; else if (o.auth) headers.authorization = `Bearer ${o.auth}`;
    const r = await fetch(`http://${base}${p}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    return { status: r.status, cache: r.headers.get('cache-control'), body: await r.json() as Record<string, unknown> };
  };
  const done = async () => { grants!.stop(); node.close(); vault!.close(); await w.done(); };
  return { w, node, call, password, apiToken, done };
}

test('the owner adds, lists, reveals and deletes; a list never has a value; the supervisor gets 403 on owner routes', async () => {
  const { call, password, apiToken, done } = await vaultWorld();
  try {
    assert.equal((await call('PUT', '/api/vault/GITHUB_TOKEN', { body: { value: VALUE, note: 'for gh' } })).status, 200);
    assert.equal((await call('PUT', '/api/vault/bad%20name', { body: { value: 'x' } })).status, 400);
    assert.equal((await call('PUT', '/api/vault/K', { body: { value: '' } })).status, 400);
    const claude = await call('PUT', '/api/vault/K', { body: { value: 'sk-ant-oat01-xyz' } });
    assert.equal(claude.status, 400);
    assert.match(String(claude.body.error), /Claude credential/);
    const list = await call('GET', '/api/vault');
    assert.equal(list.status, 200);
    assert.deepEqual((list.body.secrets as Array<{ name: string }>).map((s) => s.name), ['GITHUB_TOKEN']);
    assert.equal(list.body.key, 'file');
    assert.ok(!JSON.stringify(list.body).includes(VALUE));

    assert.equal((await call('POST', '/api/vault/GITHUB_TOKEN/reveal', { body: { password: 'nope' } })).status, 401);
    const shown = await call('POST', '/api/vault/GITHUB_TOKEN/reveal', { body: { password } });
    assert.deepEqual([shown.status, shown.body.value, shown.cache], [200, VALUE, 'no-store']);
    assert.equal((await call('POST', '/api/vault/NONE/reveal', { body: { password } })).status, 404);

    for (const [m, p] of [['GET', '/api/vault'], ['PUT', '/api/vault/X'], ['POST', '/api/vault/GITHUB_TOKEN/reveal'], ['DELETE', '/api/vault/GITHUB_TOKEN']]) {
      assert.equal((await call(m, p, { auth: apiToken, body: m === 'GET' ? undefined : { value: 'v', password } })).status, 403, `${m} ${p} is the owner's`);
    }
    assert.deepEqual((await call('DELETE', '/api/vault/GITHUB_TOKEN')).body, { ok: true });
    assert.equal((await call('DELETE', '/api/vault/GITHUB_TOKEN')).status, 404);
  } finally { await done(); }
});

test('the supervisor lists and reads only secrets open to agents', async () => {
  const { call, apiToken, done } = await vaultWorld();
  try {
    await call('PUT', '/api/vault/OPEN', { body: { value: VALUE } });
    await call('PUT', '/api/vault/CLOSED', { body: { value: CLOSED_VALUE, agents: false } });
    const listed = await call('GET', '/api/vault/agent', { auth: apiToken });
    assert.deepEqual((listed.body.secrets as Array<{ name: string }>).map((s) => s.name), ['OPEN']);
    const read = await call('GET', '/api/vault/agent/OPEN', { auth: apiToken });
    assert.deepEqual([read.status, read.body.value, read.cache], [200, VALUE, 'no-store']);
    assert.equal((await call('GET', '/api/vault/agent/CLOSED', { auth: apiToken })).status, 403);
    assert.equal((await call('GET', '/api/vault/agent/NONE', { auth: apiToken })).status, 404);
  } finally { await done(); }
});

test('a grant at spawn: the node gets a token for the names; the token reads only those, on that route only, until the session goes', async () => {
  const { w, node, call, apiToken, done } = await vaultWorld();
  const logged: string[] = [];
  const keep = { log: console.log, error: console.error, warn: console.warn };
  for (const k of ['log', 'error', 'warn'] as const) console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); };
  try {
    await call('PUT', '/api/vault/OPEN', { body: { value: VALUE } });
    await call('PUT', '/api/vault/CLOSED', { body: { value: CLOSED_VALUE, agents: false } });
    await call('PUT', '/api/vault/OTHER', { body: { value: 'other-test-value' } });
    const spawn = (body: Record<string, unknown>, auth?: string) => call('POST', '/api/sessions', { auth, body: { nodeId: 'n1', cwd: '/w', ...body } });

    assert.equal((await spawn({ secrets: ['NONE'] })).status, 400, 'an unknown secret');
    assert.equal((await spawn({ secrets: 'OPEN' })).status, 400, 'not a list');
    assert.equal((await spawn({ secrets: ['CLOSED'] }, apiToken)).status, 403, 'the supervisor and a secret closed to agents');
    assert.equal(node.calls.filter((x) => x.method === 'session.spawn').length, 0, 'a refused grant reaches no node');

    const ok = await spawn({ secrets: ['OPEN', 'CLOSED', 'OPEN'] });
    assert.equal(ok.status, 200);
    const sent = node.calls.find((x) => x.method === 'session.spawn')!.params.vault as { url: string; token: string; names: string[] };
    assert.equal(sent.url, 'http://hub/api/vault/session');
    assert.deepEqual(sent.names, ['OPEN', 'CLOSED']);
    assert.ok(sent.token.length >= 40);

    const asSession = (p: string) => call('GET', p, { auth: sent.token });
    const read = await asSession('/api/vault/session/OPEN');
    assert.deepEqual([read.status, read.body.value, read.cache], [200, VALUE, 'no-store']);
    assert.equal((await asSession('/api/vault/session/CLOSED')).body.value, CLOSED_VALUE, 'the owner granted it');
    assert.equal((await asSession('/api/vault/session/OTHER')).status, 403, 'not granted');
    for (const p of ['/api/fleet', '/api/vault/agent', '/api/vault/agent/OPEN', '/api/vault', '/api/audit']) assert.equal((await asSession(p)).status, 401, `${p} refuses a vault token`);
    assert.equal((await call('GET', '/api/vault/session/OPEN')).status, 401, 'the owner\'s cookie is not a session\'s token');
    assert.equal((await call('GET', '/api/vault/session/OPEN', { auth: apiToken })).status, 401);
    assert.equal((await call('GET', '/api/vault/session/OPEN', { auth: 'made-up' })).status, 401);
    await call('DELETE', '/api/vault/CLOSED');
    assert.equal((await asSession('/api/vault/session/CLOSED')).status, 404, 'granted, then deleted');

    // Audited by name, never with a value or the token.
    const kinds = w.db.auditEvents(100).map((e) => e.kind);
    for (const k of ['audit.vault.put', 'audit.vault.grant', 'audit.vault.use', 'audit.vault.delete']) assert.ok(kinds.includes(k), k);
    const grantEv = w.db.auditEvents(100).find((e) => e.kind === 'audit.vault.grant')!;
    assert.deepEqual([grantEv.sessionId, grantEv.data], ['s-n1', { names: ['OPEN', 'CLOSED'] }]);

    node.removed();
    await sleep(150);
    assert.equal((await asSession('/api/vault/session/OPEN')).status, 401, 'the token dies with its session');

    // Nowhere in the clear: not in an event (audit or not), a log line, or any file of the hub's data dir.
    const events = JSON.stringify(w.db.recentEvents(1000));
    for (const secret of [VALUE, CLOSED_VALUE, sent.token]) {
      assert.ok(!events.includes(secret), 'events');
      assert.ok(!logged.some((l) => l.includes(secret)), 'logs');
      for (const f of fs.readdirSync(w.dir)) {
        const p = path.join(w.dir, f);
        if (fs.statSync(p).isFile()) assert.ok(!fs.readFileSync(p).includes(secret), f);
      }
    }
  } finally {
    Object.assign(console, keep);
    await done();
  }
});

test('a grant ends with its session\'s run; the supervisor\'s holds only while the secret stays open to agents; a deleted name leaves it', async () => {
  const { node, call, apiToken, done } = await vaultWorld();
  try {
    await call('PUT', '/api/vault/OPEN', { body: { value: VALUE } });
    assert.equal((await call('POST', '/api/sessions', { auth: apiToken, body: { nodeId: 'n1', cwd: '/w', secrets: ['OPEN'] } })).status, 200);
    const token = (node.calls.find((x) => x.method === 'session.spawn')!.params.vault as { token: string }).token;
    const read = () => call('GET', '/api/vault/session/OPEN', { auth: token });
    assert.equal((await read()).status, 200);
    await call('PUT', '/api/vault/OPEN', { body: { value: VALUE, agents: false } });
    assert.equal((await read()).status, 403, 'the owner closed it to agents: the supervisor\'s grant no longer reads it');
    await call('PUT', '/api/vault/OPEN', { body: { value: VALUE, agents: true } });
    assert.equal((await read()).status, 200);
    node.session('exited');
    await sleep(150);
    assert.equal((await read()).status, 401, 'an exited session\'s token reads nothing');
    node.session('idle');
    await sleep(150);
    assert.equal((await read()).status, 200, 'resumed, it reads again');
    await call('DELETE', '/api/vault/OPEN');
    await call('PUT', '/api/vault/OPEN', { body: { value: 'a-new-secret-under-the-old-name' } });
    assert.equal((await read()).status, 403, 'a secret deleted and added again is not granted by the old grant');
  } finally { await done(); }
});

test('wrong passwords at reveal and at login share one limit', async () => {
  const { call, password, done } = await vaultWorld();
  try {
    await call('PUT', '/api/vault/K', { body: { value: VALUE } });
    for (let i = 0; i < 10; i++) assert.equal((await call('POST', '/api/vault/K/reveal', { body: { password: 'wrong' } })).status, 401);
    assert.equal((await call('POST', '/api/vault/K/reveal', { body: { password } })).status, 429, 'even the right one, past the limit');
    assert.equal((await call('POST', '/api/login', { auth: '', body: { password } })).status, 429);
  } finally { await done(); }
});

test('a browser profile is one live session\'s per node: a second spawn with it is refused, and it is listed', async () => {
  const { call, node, done } = await vaultWorld({ browser: { profile: 'whatsapp' } });
  try {
    const spawn = (browser: unknown) => call('POST', '/api/sessions', { body: { nodeId: 'n1', cwd: '/w', browser } });
    assert.equal((await spawn({ profile: '../etc' })).status, 400);
    assert.equal((await spawn({ profile: 'whatsapp' })).status, 200);
    assert.deepEqual(node.calls.find((x) => x.method === 'session.spawn')!.params.browser, { profile: 'whatsapp' });
    const again = await spawn({ profile: 'whatsapp' });
    assert.equal(again.status, 409);
    assert.match(String(again.body.error), /in use by session s-n1/);
    assert.equal((await spawn({ profile: null })).status, 200, 'an isolated browser never conflicts');
    assert.deepEqual((await call('GET', '/api/vault/profiles')).body, { profiles: [{ nodeId: 'n1', name: 'whatsapp', inUse: 's-n1' }] });
  } finally { await done(); }
});
