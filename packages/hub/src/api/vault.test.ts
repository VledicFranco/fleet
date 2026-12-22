import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SessionInfo } from '@fleet/protocol';
import { Vault } from '@fleet/vault';
import { loadSecrets } from '../auth/index.ts';
import { SessionGrants } from '../vault/index.ts';
import { arrived, closeAll, closedAfter, owner, sleep, world } from './world.testkit.ts';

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
  // A step that fails here closes what it opened, as the test's `done` would, and fails with its own error first.
  const failed = async (e: unknown): Promise<never> => { throw await closedAfter(e, () => closeAll(() => grants?.stop(), () => vault?.close(), () => w.done())); };
  const node = await w.node('idle', { accounts, results: { 'session.spawn': result, 'session.handoff': { ...result, accountId: 'a3' } } }).catch(failed);
  const { base, cookie } = await owner(w).catch(failed);
  const { apiToken } = loadSecrets(w.dir, {}).secrets;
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
  const done = () => closeAll(() => grants?.stop(), () => node.close(), () => vault?.close(), () => w.done());
  return { w, node, call, text, grants: grants!, apiToken, done };
}

test('the owner adds, lists, reveals and deletes; a list never has a value; the supervisor gets 403 on owner routes', async () => {
  const { call, apiToken, done } = await vaultWorld();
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

    // No password (ADR-013): the owner's cookie reveals one value; nothing without a credential does.
    const shown = await call('POST', '/api/vault/GITHUB_TOKEN/reveal');
    assert.deepEqual([shown.status, shown.body.value, shown.cache], [200, VALUE, 'no-store']);
    assert.equal((await call('POST', '/api/vault/NONE/reveal')).status, 404);
    const anonymous = await call('POST', '/api/vault/GITHUB_TOKEN/reveal', { auth: '' });
    assert.equal(anonymous.status, 401);
    assert.ok(!JSON.stringify(anonymous.body).includes(VALUE));

    for (const [m, p] of [['GET', '/api/vault'], ['PUT', '/api/vault/X'], ['POST', '/api/vault/GITHUB_TOKEN/reveal'], ['DELETE', '/api/vault/GITHUB_TOKEN']]) {
      assert.equal((await call(m, p, { auth: apiToken, body: m === 'GET' ? undefined : { value: 'v' } })).status, 403, `${m} ${p} is the owner's`);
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
    // The owner's cookie does not read through the agent routes: a value reaches the owner only by reveal.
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
    const sent = node.calls.find((x) => x.method === 'session.spawn')!.params.vault as { token: string; names: string[] };
    assert.deepEqual(Object.keys(sent).sort(), ['names', 'token'], 'no URL: the node builds it from the hub address it reaches');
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
    await node.heard();
    await sleep(150); // for a secret written down late, which the search below must not find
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
    await node.heard();
    assert.equal((await read()).status, 401, 'an exited session\'s token reads nothing');
    node.session('idle');
    await node.heard();
    assert.equal((await read()).status, 200, 'resumed, it reads again');
    await call('DELETE', '/api/vault/OPEN');
    await call('PUT', '/api/vault/OPEN', { body: { value: 'a-new-secret-under-the-old-name' } });
    assert.equal((await read()).status, 403, 'a secret deleted and added again is not granted by the old grant');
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
    await node.heard();
    assert.equal((await spawn({ profile: 'whatsapp' }, apiToken)).status, 200);
    node.session('exited');
    await node.heard();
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
    await node.left();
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
    await node.heard();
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
      await node.heard();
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
    await node.heard();
    assert.equal((await call('POST', '/api/sessions', { body: { nodeId: 'n1', cwd: '/w', browser: { profile: 'gmail' } } })).status, 200);
    assert.equal(w.db.profiles.chosenBy('s-n1'), 'human');
    node.removed();
    await node.heard();
    assert.equal(w.db.profiles.chosenBy('s-n1'), null);
  } finally { await done(); }
});

test("a spawn the node did not answer: only the session carrying that spawn's id takes its chooser, once and in time; any other counts as Lysica's", async () => {
  const { w, node, done } = await vaultWorld();
  try {
    w.db.profiles.pending('sp-1', 'n1', 'human', Date.now() + 60_000);
    node.session('idle', { browser: { profile: 'Gmail' }, spawnId: 'sp-1' });
    await node.heard();
    assert.equal(w.db.profiles.chosenBy('s-n1'), 'human');
    // Adopted once: the same id again finds nothing pending, so it fails closed.
    w.db.profiles.forgetSession('s-n1');
    node.session('busy', { browser: { profile: 'gmail' }, spawnId: 'sp-1' });
    await node.heard();
    assert.equal(w.db.profiles.chosenBy('s-n1'), 'supervisor');
    // An owner's pending spawn with the same profile is not taken by a session without its id, nor by another id, nor
    // on another node, nor once its time is up.
    w.db.profiles.pending('sp-2', 'n1', 'human', Date.now() + 60_000);
    w.db.profiles.pending('sp-3', 'n2', 'human', Date.now() + 60_000);
    for (const spawnId of [undefined, 'sp-9', 'sp-3']) {
      w.db.profiles.forgetSession('s-n1');
      w.db.profiles.adopt({ id: 's-n1', nodeId: 'n1', ...(spawnId ? { spawnId } : {}) });
      assert.equal(w.db.profiles.chosenBy('s-n1'), 'supervisor', String(spawnId));
    }
    w.db.profiles.forgetSession('s-n1');
    w.db.profiles.adopt({ id: 's-n1', nodeId: 'n1', spawnId: 'sp-2' }, Date.now() + 61_000);
    assert.equal(w.db.profiles.chosenBy('s-n1'), 'supervisor', 'past its time');
    // An isolated browser has no chooser to record.
    w.db.profiles.forgetSession('s-n1');
    node.session('idle', { browser: { profile: null } });
    await node.heard();
    await sleep(150); // for a chooser recorded late, which must not be
    assert.equal(w.db.profiles.chosenBy('s-n1'), null);
  } finally { await done(); }
});

test("the race: Lysica's spawn goes unanswered, the owner's spawn to the offline node is settled, and Lysica's session that turns up stays hers", async () => {
  const a = await world();
  const { apiToken } = loadSecrets(a.dir, {}).secrets;
  let b: Awaited<ReturnType<typeof world>> | null = null;
  try {
    const accounts = [{ id: 'a2', status: 'ready' }];
    const na = await a.node('exited', { accounts, hold: ['session.spawn'] });
    a.db.profiles.setAgents('n1', 'gmail', 'gmail', true);
    const lysica = fetch(`http://${(await owner(a)).base}/api/sessions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${apiToken}` }, body: JSON.stringify({ nodeId: 'n1', cwd: '/w', browser: { profile: 'gmail' } }) });
    const spawnId = String((await arrived(na, 'session.spawn')).params.spawnId);
    assert.ok(spawnId.length > 8, 'a named profile\'s spawn carries the hub\'s id for it');
    na.close();
    assert.equal((await lysica).status, 503, 'the link dropped before an answer: the node may still start it');
    // The hub restarts (its in-memory lock goes; the pending chooser, on disk, stays). The node reports in before it
    // started that session (its accounts are known again), and drops again.
    await a.done(true);
    b = await world(a.dir);
    const { base, cookie } = await owner(b);
    const gone = await b.node('exited', { accounts });
    gone.close();
    await gone.left();
    const ownerSpawn = () => fetch(`http://${base}/api/sessions`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ nodeId: 'n1', accountId: 'a2', cwd: '/w', browser: { profile: 'gmail' } }) });
    const first = await ownerSpawn();
    assert.equal(first.status, 503);
    assert.match(String((await first.json() as { error: string }).error), /offline/);
    // Never sent: settled at once, nothing held (a second try is not refused as "a session starting").
    assert.equal((await ownerSpawn()).status, 503);
    // The node comes back with the session Lysica's spawn started.
    const nb = await b.node('idle', { accounts });
    nb.session('idle', { browser: { profile: 'gmail' }, spawnId });
    await nb.heard();
    assert.equal(b.db.profiles.chosenBy('s-n1'), 'supervisor', "recorded as Lysica's choice, not the owner's");
    // So once the owner closes the profile, the hub does not start it there again.
    b.db.profiles.setAgents('n1', 'gmail', 'gmail', false);
    assert.match(String(b.hub.relaunchRefused(b.hub.sessions.get('s-n1')!, 'system')?.error), /Lysica chose/);
    nb.close();
  } finally {
    if (b) await b.done(); else await a.done();
  }
});

test('a spawn whose pending chooser cannot be written holds nothing: the next spawn with that profile is not refused as starting', async () => {
  const { w, call, done } = await vaultWorld();
  const keep = console.error;
  console.error = () => undefined;
  try {
    const pending = w.db.profiles.pending.bind(w.db.profiles);
    w.db.profiles.pending = () => { throw new Error('the database is busy'); };
    const spawn = () => call('POST', '/api/sessions', { body: { nodeId: 'n1', cwd: '/w', browser: { profile: 'gmail' } } });
    assert.equal((await spawn()).status, 500);
    w.db.profiles.pending = pending;
    assert.equal((await spawn()).status, 200, 'no lock was left behind');
  } finally {
    console.error = keep;
    await done();
  }
});

test("a node's inventory drops the choices of its sessions it no longer has, as grants are; other nodes' stay", async () => {
  const w = await world();
  try {
    w.db.profiles.chose('s-n1', 'n1', 'human');
    w.db.profiles.chose('s-gone', 'n1', 'human');
    w.db.profiles.chose('s-n2', 'n2', 'human');
    const node = await w.node('idle'); // given once the hub has taken its inventory
    await sleep(150); // for the two choices that stay to be dropped late, which they must not be
    assert.equal(w.db.profiles.chosenBy('s-n1'), 'human', 'still in its inventory');
    assert.equal(w.db.profiles.chosenBy('s-gone'), null, 'gone while the hub was not listening');
    assert.equal(w.db.profiles.chosenBy('s-n2'), 'human', 'its node has not reported');
    node.forget();
    await node.heard();
    assert.equal(w.db.profiles.chosenBy('s-n1'), null);
    node.close();
  } finally { await w.done(); }
});
