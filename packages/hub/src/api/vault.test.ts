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

/** A hub with a vault on its data dir, and the stand-in node `n1` (account a2, and a3 when `spare`: a rotation has somewhere to go). */
async function vaultWorld(spawned: Partial<SessionInfo> = {}, spare = false) {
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
  const accounts = [{ id: 'a2', status: 'ready' }, ...(spare ? [{ id: 'a3', status: 'ready' }] : [])];
  const node = await w.node('idle', { accounts, results: { 'session.spawn': result, 'session.handoff': { ...result, accountId: 'a3' } } });
  const { base, cookie } = await owner(w);
  const { password, apiToken } = loadSecrets(w.dir, {}).secrets;
  const call = async (method: string, p: string, o: { auth?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (o.auth === undefined) headers.cookie = cookie; else if (o.auth) headers.authorization = `Bearer ${o.auth}`;
    const r = await fetch(`http://${base}${p}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    return { status: r.status, cache: r.headers.get('cache-control'), body: await r.json() as Record<string, unknown> };
  };
  /** A GET with a bearer token, its body as text (a ?raw read). */
  const text = async (p: string, token: string) => {
    const r = await fetch(`http://${base}${p}`, { headers: { authorization: `Bearer ${token}` } });
    return { status: r.status, type: r.headers.get('content-type'), cache: r.headers.get('cache-control'), body: await r.text() };
  };
  const done = async () => { grants!.stop(); node.close(); vault!.close(); await w.done(); };
  return { w, node, call, text, grants: grants!, password, apiToken, done };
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
    // The owner's cookie does not read through the agent routes: a value reaches the owner only by reveal (the password).
    for (const p of ['/api/vault/agent', '/api/vault/agent/OPEN', '/api/vault/agent/CLOSED']) {
      const got = await call('GET', p);
      assert.equal(got.status, 403, p);
      assert.ok(!JSON.stringify(got.body).includes(VALUE) && !JSON.stringify(got.body).includes(CLOSED_VALUE));
    }
  } finally { await done(); }
});

test('a grant at spawn: the node gets a token for the names; the token reads only those, on that route only, until the session goes', async () => {
  const { w, node, call, text, apiToken, done } = await vaultWorld();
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
    // ?raw: the bare value as text, for a shell variable; refusals stay JSON errors.
    const raw = await text('/api/vault/session/OPEN?raw', sent.token);
    assert.deepEqual([raw.status, raw.body, raw.type, raw.cache], [200, VALUE, 'text/plain; charset=utf-8', 'no-store']);
    assert.equal((await text('/api/vault/session/OTHER?raw', sent.token)).status, 403);
    assert.equal((await text('/api/vault/session/OPEN?raw', 'made-up')).status, 401);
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
    assert.deepEqual((await call('GET', '/api/vault/profiles')).body, { profiles: [{ nodeId: 'n1', name: 'whatsapp', inUse: 's-n1', agents: false }] });
  } finally { await done(); }
});

test('the supervisor uses a named browser profile only once the owner opens it to agents; an isolated one always', async () => {
  const { w, node, call, apiToken, done } = await vaultWorld({ browser: { profile: 'whatsapp' } });
  try {
    const spawn = (browser: unknown, auth?: string) => call('POST', '/api/sessions', { auth, body: { nodeId: 'n1', cwd: '/w', browser } });
    const spawned = () => node.calls.filter((x) => x.method === 'session.spawn').length;
    const unknown = await spawn({ profile: 'whatsapp' }, apiToken);
    assert.equal(unknown.status, 403, 'a profile the hub has no record of');
    assert.match(String(unknown.body.error), /no browser profile whatsapp/);
    assert.equal(spawned(), 0, 'refused before any node is asked');

    // The owner's first use records it, closed to agents.
    assert.equal((await spawn({ profile: 'whatsapp' })).status, 200);
    assert.deepEqual((await call('GET', '/api/vault/profiles')).body, { profiles: [{ nodeId: 'n1', name: 'whatsapp', inUse: 's-n1', agents: false }] });
    const closed = await spawn({ profile: 'WhatsApp' }, apiToken);
    assert.equal(closed.status, 403, 'closed, whatever the case of its name');
    assert.match(String(closed.body.error), /has not opened the browser profile whatsapp to agents/);

    // Only the owner opens it; a bad body, name or node is refused.
    const open = (body: unknown, auth?: string, at = 'n1/whatsapp') => call('POST', `/api/vault/profiles/${at}`, { auth, body });
    assert.equal((await open({ agents: true }, apiToken)).status, 403);
    assert.equal((await open({ agents: 'yes' })).status, 400);
    assert.equal((await open({ agents: true }, undefined, 'n1/bad%20name')).status, 400);
    assert.equal((await open({ agents: true }, undefined, 'nope/whatsapp')).status, 404);
    const opened = await open({ agents: true }, undefined, 'n1/WhatsApp');
    assert.deepEqual([opened.status, opened.body], [200, { nodeId: 'n1', name: 'whatsapp', agents: true }], 'the name as first used');
    assert.deepEqual((await call('GET', '/api/vault/profiles')).body.profiles, [{ nodeId: 'n1', name: 'whatsapp', inUse: 's-n1', agents: true }]);
    const audit = w.db.auditEvents(100).find((e) => e.kind === 'audit.vault.profile')!;
    assert.deepEqual([audit.actor, audit.nodeId, audit.data], ['human', 'n1', { name: 'whatsapp', agents: true }]);

    // Open, but held by a live session: the usual 409. Freed: the supervisor may start one with it.
    assert.equal((await spawn({ profile: 'whatsapp' }, apiToken)).status, 409);
    node.session('exited');
    await sleep(150);
    assert.equal((await spawn({ profile: 'whatsapp' }, apiToken)).status, 200);
    node.session('exited');
    await sleep(150);
    // Closed again by the owner: refused again. An isolated browser needs no opening.
    assert.equal((await open({ agents: false })).status, 200);
    assert.equal((await spawn({ profile: 'whatsapp' }, apiToken)).status, 403);
    assert.equal((await spawn({ profile: null }, apiToken)).status, 200);
  } finally { await done(); }
});

test('a session token answers 503, not a value, while its session\'s computer has not reported in', async () => {
  const { node, call, done } = await vaultWorld();
  try {
    await call('PUT', '/api/vault/OPEN', { body: { value: VALUE } });
    assert.equal((await call('POST', '/api/sessions', { body: { nodeId: 'n1', cwd: '/w', secrets: ['OPEN'] } })).status, 200);
    const token = (node.calls.find((x) => x.method === 'session.spawn')!.params.vault as { token: string }).token;
    assert.equal((await call('GET', '/api/vault/session/OPEN', { auth: token })).status, 200);
    // The link drops: the hub still remembers the session as running, but cannot tell whether it is.
    node.close();
    await sleep(150);
    const r = await call('GET', '/api/vault/session/OPEN', { auth: token });
    assert.equal(r.status, 503);
    assert.match(String(r.body.error), /reconnecting/);
    assert.equal(r.body.value, undefined);
  } finally { await done(); }
});

test('the spawn is audited before its grant is bound: a bind that fails still leaves the spawn on record, and no grant', async () => {
  const { w, node, call, grants, done } = await vaultWorld();
  const keep = console.error;
  console.error = () => undefined;
  try {
    await call('PUT', '/api/vault/OPEN', { body: { value: VALUE } });
    grants.bind = () => { throw new Error('the grant store is full'); };
    const r = await call('POST', '/api/sessions', { body: { nodeId: 'n1', cwd: '/w', secrets: ['OPEN'] } });
    assert.equal(r.status, 500);
    const kinds = w.db.auditEvents(100).map((e) => e.kind);
    assert.ok(kinds.includes('audit.spawn'), 'the session the node started is on record');
    assert.ok(!kinds.includes('audit.vault.grant'), 'no grant is claimed');
    const token = (node.calls.find((x) => x.method === 'session.spawn')!.params.vault as { token: string }).token;
    assert.equal((await call('GET', '/api/vault/session/OPEN', { auth: token })).status, 401, 'its token reads nothing');
  } finally {
    console.error = keep;
    await done();
  }
});

test('a supervisor handoff, which relaunches a session on its browser profile, needs that profile opened to agents too', async () => {
  const { call, node, apiToken, done } = await vaultWorld({ browser: { profile: 'gmail' } });
  try {
    // Lysica drives every worker (the owner's switch), so arbitration lets her hand this one off.
    assert.equal((await call('POST', '/api/lysica/drive', { body: { drive: true } })).status, 200);
    assert.equal((await call('POST', '/api/sessions', { body: { nodeId: 'n1', cwd: '/w', browser: { profile: 'gmail' } } })).status, 200);
    node.session('exited', { browser: { profile: 'gmail' } });
    await sleep(150);
    const handoff = () => call('POST', '/api/sessions/s-n1/handoff', { auth: apiToken, body: {} });
    const closed = await handoff();
    assert.equal(closed.status, 403, 'the owner never opened gmail to agents');
    assert.match(String(closed.body.error), /has not opened the browser profile gmail to agents/);
    assert.equal(node.calls.filter((x) => x.method === 'session.handoff').length, 0);
    await call('POST', '/api/vault/profiles/n1/gmail', { body: { agents: true } });
    // Opened: past the profile check (this stand-in node has no second account, hence the 409).
    const opened = await handoff();
    assert.equal(opened.status, 409);
    assert.match(String(opened.body.error), /no ready account/);
  } finally { await done(); }
});

test('a supervisor handoff of a session holding a secret the owner closed to agents is refused; the owner may hand it off', async () => {
  const { call, node, apiToken, done } = await vaultWorld({}, true);
  try {
    assert.equal((await call('POST', '/api/lysica/drive', { body: { drive: true } })).status, 200);
    await call('PUT', '/api/vault/OPEN', { body: { value: VALUE } });
    await call('PUT', '/api/vault/CLOSED', { body: { value: CLOSED_VALUE, agents: false } });
    assert.equal((await call('POST', '/api/sessions', { body: { nodeId: 'n1', cwd: '/w', secrets: ['OPEN', 'CLOSED'] } })).status, 200);
    const handoffs = () => node.calls.filter((x) => x.method === 'session.handoff').length;
    const refused = await call('POST', '/api/sessions/s-n1/handoff', { auth: apiToken, body: {} });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error, 'only the owner can hand off a session that holds a secret closed to agents: CLOSED');
    assert.equal(handoffs(), 0, 'refused before the node is asked');
    // Opened to agents by the owner: Lysica may hand it off.
    await call('PUT', '/api/vault/CLOSED', { body: { value: CLOSED_VALUE, agents: true } });
    assert.equal((await call('POST', '/api/sessions/s-n1/handoff', { auth: apiToken, body: {} })).status, 200);
    await call('PUT', '/api/vault/CLOSED', { body: { value: CLOSED_VALUE, agents: false } });
    assert.equal((await call('POST', '/api/sessions/s-n1/handoff', { body: { accountId: 'a2' } })).status, 200, 'the owner always');
    assert.equal(handoffs(), 2);
  } finally { await done(); }
});

test("a rotation leaves a session Lysica started on a profile the owner closed since as it is, and says why; the owner's session still rotates", async () => {
  for (const by of ['supervisor', 'human'] as const) {
    const { w, call, node, apiToken, done } = await vaultWorld({ browser: { profile: 'gmail' } }, true);
    try {
      await call('POST', '/api/vault/profiles/n1/gmail', { body: { agents: true } });
      node.session('exited');
      await sleep(150);
      assert.equal((await call('POST', '/api/sessions', { auth: by === 'supervisor' ? apiToken : undefined, body: { nodeId: 'n1', cwd: '/w', browser: { profile: 'gmail' } } })).status, 200);
      // The owner closes the profile while the session runs: it keeps running (nothing stops it).
      await call('POST', '/api/vault/profiles/n1/gmail', { body: { agents: false } });
      assert.equal(node.calls.filter((x) => x.method === 'session.kill').length, 0);
      node.session('limited', { browser: { profile: 'gmail' } });
      for (let i = 0; i < 30 && !w.db.sessionEvents('s-n1').some((e) => e.kind.startsWith('rotation.')) && !node.calls.some((x) => x.method === 'session.handoff'); i++) await sleep(100);
      const handoffs = node.calls.filter((x) => x.method === 'session.handoff').length;
      const unavailable = w.db.sessionEvents('s-n1').find((e) => e.kind === 'rotation.unavailable');
      if (by === 'supervisor') {
        assert.equal(handoffs, 0, 'Lysica chose it: not started again there');
        assert.match(String(unavailable?.data.reason), /Lysica chose this session.s browser profile gmail, which the owner has not opened to agents/);
        // The keeper's own move (actor system) is refused the same way.
        await assert.rejects(w.hub.handoff('s-n1', 'a3', 'system'), /Lysica chose/);
        assert.equal((await call('POST', '/api/sessions/s-n1/handoff', { body: { accountId: 'a3' } })).status, 200, 'the owner may still move it');
      } else {
        assert.equal(handoffs, 1, "the owner chose it: the rotation keeps the owner's choice");
        assert.equal(unavailable, undefined);
      }
    } finally { await done(); }
  }
});

test("who chose a session's profile is forgotten with the session", async () => {
  const { w, call, node, done } = await vaultWorld({ browser: { profile: 'gmail' } });
  try {
    assert.equal((await call('POST', '/api/sessions', { body: { nodeId: 'n1', cwd: '/w', browser: { profile: null } } })).status, 200);
    node.session('exited');
    await sleep(150);
    assert.equal((await call('POST', '/api/sessions', { body: { nodeId: 'n1', cwd: '/w', browser: { profile: 'gmail' } } })).status, 200);
    assert.equal(w.db.profiles.chosenBy('s-n1'), 'human');
    node.removed();
    await sleep(150);
    assert.equal(w.db.profiles.chosenBy('s-n1'), null);
  } finally { await done(); }
});

test('a spawn the node did not answer: the session that turns up with its profile takes the chooser recorded before the node was asked', async () => {
  const { w, node, done } = await vaultWorld();
  try {
    w.db.profiles.choosing('n1', 'gmail', 'human');
    node.session('idle', { browser: { profile: 'Gmail' } });
    await sleep(150);
    assert.equal(w.db.profiles.chosenBy('s-n1'), 'human');
    // Adopted once: nothing is left pending for the next session with that profile.
    w.db.profiles.forgetSession('s-n1');
    node.session('busy', { browser: { profile: 'gmail' } });
    await sleep(150);
    assert.equal(w.db.profiles.chosenBy('s-n1'), null);
  } finally { await done(); }
});
