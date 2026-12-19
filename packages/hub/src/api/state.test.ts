// What survives a hub restart (ADR-016): the sessions and accounts of computers that are away, and what the page keeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { owner, sleep, world } from './world.testkit.ts';

const ready = [{ id: 'a2', status: 'ready' }];

test('a restarted hub lists an away computer\'s sessions and accounts, offline; what the computer reports then wins', async () => {
  const w = await world();
  const n = await w.node('busy', { accounts: ready });
  n.session('idle', { lastMessage: 'done' });
  await sleep(50);
  await w.done(true);
  const r = await world(w.dir);
  try {
    assert.equal(r.hub.nodes.get('n1')?.online, false);
    assert.deepEqual([r.hub.sessions.get('s-n1')?.state, r.hub.sessions.get('s-n1')?.lastMessage], ['idle', 'done']);
    assert.equal(r.hub.accounts.get('a2')?.status, 'ready');
    assert.equal(r.hub.reported.has('n1'), false, 'recalled is not reported: whoever needs the truth still waits for it');
    const back = await r.node('busy', { accounts: [] });
    await sleep(50);
    assert.equal(r.hub.sessions.get('s-n1')?.state, 'busy');
    assert.equal(r.hub.accounts.has('a2'), false);
    back.forget();
    await sleep(50);
    assert.equal(r.hub.sessions.size, 0);
  } finally { await r.done(true); }
  const last = await world(w.dir);
  try {
    assert.equal(last.hub.sessions.size + last.hub.accounts.size, 0, 'forgotten on disk too');
  } finally { await last.done(); }
});

test('a session recalled as out of usage is still rotated when its computer first reports it so', async () => {
  const accounts = [{ id: 'a2', status: 'ready' }];
  const w = await world(undefined, null, undefined, { rotateResumePrompt: '' });
  await w.node('limited', { accounts });
  await sleep(50);
  await w.done(true);
  const r = await world(w.dir, null, undefined, { rotateResumePrompt: '' });
  try {
    assert.equal(r.hub.sessions.get('s-n1')?.state, 'limited');
    const n = await r.node('limited', { accounts: [...accounts, { id: 'a3', status: 'ready' }] });
    await sleep(100);
    assert.equal(n.calls.filter((c) => c.method === 'session.handoff').length, 1);
  } finally { await r.done(); }
});

test('a release: the new hub reads the registry again when it gets the port, and the old one writes nothing on standby', async () => {
  const old = await world();
  await old.node('busy');
  await sleep(50);
  const next = await world(old.dir); // started for its canary while the old one serves
  try {
    const n = await old.node('busy', { nodeId: 'n1' });
    n.session('idle');
    await sleep(50);
    assert.equal(next.hub.sessions.get('s-n1')?.state, 'busy');
    next.hub.activate();
    assert.equal(next.hub.sessions.get('s-n1')?.state, 'idle');
    old.hub.standby();
    (old.hub as unknown as { setSession(s: unknown): void }).setSession({ ...old.hub.sessions.get('s-n1')!, state: 'exited' });
    next.hub.activate();
    assert.equal(next.hub.sessions.get('s-n1')?.state, 'idle');
  } finally { await old.done(true); await next.done(); }
});

test('what the page keeps: the owner\'s only, checked, and there after a restart', async () => {
  const w = await world();
  const call = async (x: Awaited<ReturnType<typeof world>>, method: string, p: string, body?: unknown) => {
    const { base, cookie } = await owner(x);
    const res = await fetch(`http://${base}${p}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() as { values?: unknown } };
  };
  assert.equal((await call(w, 'PUT', '/api/state/ns.model', { value: 'opus' })).status, 200);
  assert.equal((await call(w, 'PUT', '/api/state/seen', { value: 0 })).status, 200);
  assert.equal((await call(w, 'PUT', '/api/state/seen', {})).status, 400);
  assert.equal((await call(w, 'PUT', '/api/state/..%2Fx', { value: 1 })).status, 400);
  assert.equal((await call(w, 'PUT', '/api/state/big', { value: 'x'.repeat(17_000) })).status, 400);
  await w.done(true);
  const r = await world(w.dir);
  try {
    assert.deepEqual((await call(r, 'GET', '/api/state')).body.values, { 'ns.model': 'opus', seen: 0 });
    assert.equal((await call(r, 'DELETE', '/api/state/seen')).status, 200);
    assert.deepEqual((await call(r, 'GET', '/api/state')).body.values, { 'ns.model': 'opus' });
  } finally { await r.done(true); }
  fs.rmSync(w.dir, { recursive: true, force: true });
});
