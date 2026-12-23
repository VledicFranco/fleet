// The per-account session cap (H-3) on a real hub and server with a stand-in node: a spawn on a full account is
// refused (409), the hub's own pick skips it, a handoff to it (unaudited) and the revive of a session on it are refused,
// a start in flight holds its place until the node answers (past a timeout too), a rotation the cap blocked runs once
// when a place frees up (and failed retries cannot set each other off), and with no cap nothing changes.
// A stand-in node is given once the hub has taken its inventory; a test waits for what must happen (until, arrived,
// heard), and a fixed sleep is only ever a window for what must not.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { arrived, owner, sleep, until, world } from './world.testkit.ts';

const t = new Date().toISOString();
const session = (id: string, accountId: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id, nodeId: 'n1', accountId, name: id, cwd: '/w', role: 'worker', state: 'idle', createdAt: t, updatedAt: t, cols: 80, rows: 24, autoRotate: false, grant: 'observe', ...over,
});
// a1 has more headroom than a2, so the hub's pick prefers it while it has a place.
const accounts = [{ id: 'a1', status: 'ready', usage: { weekPct: 10, observedAt: t, source: 'probe' } }, { id: 'a2', status: 'ready' }];

async function call(w: Awaited<ReturnType<typeof world>>, path: string, body: Record<string, unknown>, as?: { base: string; cookie: string }): Promise<{ status: number; body: Record<string, unknown> }> {
  const { base, cookie } = as ?? await owner(w);
  const r = await fetch(`http://${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: `http://${base}` }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as Record<string, unknown> };
}

// Side by side: each test has a hub, a port and a data folder of its own, and spends its time waiting.
describe('the cap', { concurrency: 4 }, () => {
test('an account at its cap: spawns on it are refused, the pick skips it, and so do a handoff to it and a revive on it', async () => {
  const w = await world(undefined, null, undefined, { maxSessionsPerAccount: 1 });
  try {
    // The stand-in's own session (s-n1) is on a2 and exited; every spawn it answers puts s-new on a1.
    const node = await w.node('exited', { accounts, results: { 'session.spawn': session('s-new', 'a1') } });
    const spawns = () => node.calls.filter((c) => c.method === 'session.spawn').map((c) => c.params.accountId);

    assert.equal((await call(w, '/api/sessions', { nodeId: 'n1', cwd: '/w' })).status, 200);
    assert.deepEqual(spawns(), ['a1'], 'the most headroom while it has a place');
    const refused = await call(w, '/api/sessions', { nodeId: 'n1', cwd: '/w', accountId: 'a1' });
    assert.equal(refused.status, 409);
    assert.match(String(refused.body.error), /account a1 has reached its session cap \(1\)/);
    assert.deepEqual(spawns(), ['a1'], 'the node was never asked');
    assert.equal((await call(w, '/api/sessions', { nodeId: 'n1', cwd: '/w' })).status, 200);
    assert.deepEqual(spawns(), ['a1', 'a2'], 'the pick skips the full account despite its headroom');

    const handoff = await call(w, '/api/sessions/s-n1/handoff', { accountId: 'a1' });
    assert.equal(handoff.status, 409, 'no handoff onto a full account');
    assert.ok(!node.calls.some((c) => c.method === 'session.handoff'));
    assert.ok(!w.db.auditEvents().some((e) => e.kind === 'audit.handoff'), 'a handoff the hub refused is not audited as one');

    // a2 fills up too: the exited session on it is not revived, and no account is left to pick.
    w.hub.sessions.set('s-other', session('s-other', 'a2', { state: 'busy' }));
    await assert.rejects(w.hub.rpc('n1', 'session.revive', { sessionId: 's-n1' }), (e: unknown) => e instanceof HttpError && e.status === 409);
    assert.ok(!node.calls.some((c) => c.method === 'session.revive'));
    assert.equal((await call(w, '/api/sessions', { nodeId: 'n1', cwd: '/w' })).status, 409);
    assert.equal(w.hub.pickAccount('n1'), null);

    // Exited, login and probe sessions hold no place.
    w.hub.sessions.set('s-other', session('s-other', 'a2', { state: 'exited' }));
    w.hub.sessions.set('s-login', session('s-login', 'a2', { role: 'login' }));
    assert.equal(w.hub.pickAccount('n1')?.id, 'a2');
  } finally { w.hub.sessions.delete('s-other'); w.hub.sessions.delete('s-login'); await w.done(); }
});

test('a start the node has not answered holds its place, also past a timeout; one the node refused gives it back', async () => {
  const w = await world(undefined, null, undefined, { maxSessionsPerAccount: 1 });
  try {
    await w.node('exited', { accounts, hold: ['session.spawn'] });
    const as = await owner(w); // logged in first: the second spawn must come well inside the first one's wait
    // Caught now: it times out after the second spawn was asked.
    const slow = w.hub.rpc('n1', 'session.spawn', { accountId: 'a1', cwd: '/w', role: 'worker' }, 3000).then(() => 'answered', (e: Error) => e.message);
    const second = await call(w, '/api/sessions', { nodeId: 'n1', cwd: '/w', accountId: 'a1' }, as);
    assert.equal(second.status, 409, 'two quick spawns cannot both take the last place');
    await assert.rejects(w.hub.rpc('n1', 'session.spawn', { accountId: 'a1', cwd: '/w', role: 'worker' }), (e: unknown) => e instanceof HttpError && e.unsent, 'refused before it reached the node');
    // A login session is not capped.
    const login = w.hub.rpc('n1', 'session.spawn', { accountId: 'a1', cwd: '/w', role: 'login' }, 300);
    await assert.rejects(login, (e: unknown) => !(e instanceof HttpError && e.status === 409), 'sent to the node, not refused');
    assert.match(await slow, /timed out/);
    assert.deepEqual([...w.hub.fullAccounts()], ['a1'], 'the node may have started it: its place stays until the node can report it');
  } finally { await w.done(); }
  const r = await world(undefined, null, undefined, { maxSessionsPerAccount: 1 });
  try {
    await r.node('exited', { accounts, refuse: { 'session.spawn': 'account a1 needs login' } });
    await assert.rejects(r.hub.rpc('n1', 'session.spawn', { accountId: 'a1', cwd: '/w', role: 'worker' }));
    assert.deepEqual([...r.hub.fullAccounts()], [], 'a start the node refused gave its place back at once');
  } finally { await r.done(); }
});

type Trigger = 'exit' | 'removed' | 'inventory' | 'failed start';
/** s-n1 (on a2, autoRotate) runs out while a1, the only other account, is full; then `trigger` frees a1's place. */
async function blockedRotation(trigger: Trigger) {
  const w = await world(undefined, null, undefined, { maxSessionsPerAccount: 1 });
  try {
    const results = { 'session.handoff': session('s-n1', 'a1', { autoRotate: true }), 'session.submit': { accepted: true } };
    const node = await w.node('idle', trigger === 'failed start' ? { accounts, results, delayMs: 300, refuse: { 'session.spawn': 'account a1 needs login' } } : { accounts, results });
    const events: Array<{ kind: string; data?: Record<string, unknown> }> = [];
    w.hub.bus.on('event', (e) => events.push(e));
    // a1's place: a running session, or a start the node will refuse.
    const start = trigger === 'failed start' ? w.hub.rpc('n1', 'session.spawn', { accountId: 'a1', cwd: '/w', role: 'worker' }).catch(() => 'refused') : null;
    if (!start) node.send({ t: 'session', session: session('s-other', 'a1', { state: 'busy' }) });
    node.send({ t: 'session', session: session('s-n1', 'a2', { autoRotate: true, state: 'limited' }) });
    // From here 150 ms for a handoff while a1 is full, which must not come (a start the node refuses frees a1's place only
    // 300 ms after it reached the node).
    const full = sleep(150);
    await until('the rotation to be refused', () => events.some((e) => e.kind === 'rotation.unavailable'));
    await full;
    const unavailable = events.find((e) => e.kind === 'rotation.unavailable');
    const reason = String(unavailable?.data?.reason);
    const cap = unavailable?.data?.cap;
    const before = node.calls.filter((c) => c.method === 'session.handoff').length;
    if (trigger === 'exit') node.send({ t: 'session', session: session('s-other', 'a1', { state: 'exited' }) });
    if (trigger === 'removed') node.send({ t: 'session.removed', sessionId: 's-other' });
    if (trigger === 'inventory') node.send({ t: 'inventory', accounts: accounts.map((a) => ({ nodeId: 'n1', name: a.id, configDir: `/c/${a.id}`, ...a })), sessions: [session('s-n1', 'a2', { autoRotate: true, state: 'limited' })] });
    await start;
    // The handoff the freed place lets through; then 400 ms more for a second one, which must not come (a wait for what
    // must not happen: a slow computer can only make it see less, never fail a good hub).
    await arrived(node, 'session.handoff');
    await sleep(400);
    const handoffs = node.calls.filter((c) => c.method === 'session.handoff');
    return { reason, cap, before, handoffs };
  } finally { await w.done(); }
}

for (const trigger of ['exit', 'removed', 'inventory', 'failed start'] as const) {
  test(`a rotation the cap blocked says so, and runs once when a place frees up (${trigger})`, async () => {
    const r = await blockedRotation(trigger);
    assert.match(r.reason, /session cap \(1\)/, 'the cap, not usage, is named');
    assert.equal(r.cap, 1);
    assert.equal(r.before, 0, 'no handoff while every other account is full');
    assert.deepEqual(r.handoffs.map((c) => c.params.toAccountId), ['a1'], 'exactly one handoff, onto the freed account');
  });
}

test('handoffs the node keeps refusing do not set each other off: each blocked rotation is retried once', async () => {
  const w = await world(undefined, null, undefined, { maxSessionsPerAccount: 1 });
  try {
    const node = await w.node('idle', { accounts, refuse: { 'session.handoff': 'handoff failed: could not copy the conversation to a1: ENOSPC' } });
    const unavailable: string[] = [];
    w.hub.bus.on('event', (e) => { if (e.kind === 'rotation.unavailable') unavailable.push(e.sessionId); });
    node.send({ t: 'session', session: session('s-other', 'a1', { state: 'busy' }) });
    node.send({ t: 'session', session: session('s-n1', 'a2', { autoRotate: true, state: 'limited' }) });
    node.send({ t: 'session', session: session('s-b', 'a2', { autoRotate: true, state: 'limited' }) });
    const full = sleep(150); // for a handoff while a1 is full, which must not come
    await until('both rotations to be refused', () => unavailable.includes('s-n1') && unavailable.includes('s-b'));
    await full;
    const handoffs = () => node.calls.filter((c) => c.method === 'session.handoff').map((c) => String(c.params.sessionId)).sort();
    node.send({ t: 'session', session: session('s-other', 'a1', { state: 'exited' }) });
    // A try for each; then the same two windows as before for more, which must not come.
    await until('a handoff for each blocked session', () => handoffs().length >= 2);
    await sleep(500);
    assert.deepEqual(handoffs(), ['s-b', 's-n1'], 'one try for each blocked session');
    await sleep(500);
    assert.deepEqual(handoffs(), ['s-b', 's-n1'], 'and no more after that');
    assert.deepEqual(unavailable.sort(), ['s-b', 's-n1'], 'each told once, though one freed place was offered to both');
  } finally { await w.done(); }
});

test('a hub learning a node\'s sessions counts them all before any rotates: no handoff onto an account its own list fills', async () => {
  const w = await world(undefined, null, undefined, { maxSessionsPerAccount: 1 });
  try {
    const node = await w.node('idle', { accounts, results: { 'session.handoff': session('s-n1', 'a1') } });
    const events: Array<{ kind: string; sessionId?: string | null }> = [];
    w.hub.bus.on('event', (e) => events.push(e));
    const inventory = { t: 'inventory', accounts: accounts.map((a) => ({ nodeId: 'n1', name: a.id, configDir: `/c/${a.id}`, ...a })), sessions: [session('s-n1', 'a2', { autoRotate: true, state: 'limited' }), session('s-other', 'a1', { state: 'busy' })] };
    node.send(inventory);
    await until('the rotation to be refused', () => events.some((e) => e.kind === 'rotation.unavailable'));
    await sleep(300);
    assert.equal(node.calls.filter((c) => c.method === 'session.handoff').length, 0, 's-other, listed after it, fills a1');
    // The same list again (a reconnect) and a retry the cap blocks again: the owner is told once.
    node.send(inventory);
    await node.heard();
    await sleep(200);
    assert.equal(events.filter((e) => e.kind === 'rotation.unavailable').length, 1);
  } finally { await w.done(); }
});

test('a session that runs out again after it recovered is announced again', async () => {
  const w = await world(undefined, null, undefined, { maxSessionsPerAccount: 1 });
  try {
    const node = await w.node('idle', { accounts });
    const unavailable: string[] = [];
    w.hub.bus.on('event', (e) => { if (e.kind === 'rotation.unavailable') unavailable.push(e.sessionId); });
    node.send({ t: 'session', session: session('s-other', 'a1', { state: 'busy' }) });
    for (const state of ['limited', 'idle', 'limited'] as const) {
      node.send({ t: 'session', session: session('s-x', 'a2', { autoRotate: true, state }) });
      await node.heard();
    }
    await until('the second announcement', () => unavailable.length >= 2);
    await sleep(300); // for a third, or a handoff, which must not come (from the first message, the 300 ms it had)
    assert.deepEqual(unavailable, ['s-x', 's-x']);
    assert.ok(!node.calls.some((c) => c.method === 'session.handoff'));
  } finally { await w.done(); }
});

test('a place freed while the hub was on standby is acted on when it gets the port back (a rollback)', async () => {
  const w = await world(undefined, null, undefined, { maxSessionsPerAccount: 1 });
  try {
    const node = await w.node('idle', { accounts, hold: ['session.spawn'], results: { 'session.handoff': session('s-n1', 'a1', { autoRotate: true }), 'session.submit': { accepted: true } } });
    node.send({ t: 'session', session: session('s-other', 'a1', { state: 'busy' }) });
    node.send({ t: 'session', session: session('s-n1', 'a2', { autoRotate: true, state: 'limited' }) });
    const full = sleep(200); // for a handoff while a1 is full, which must not come
    await until('the rotation to be refused', () => w.db.sessionEvents('s-n1').some((e) => e.kind === 'rotation.unavailable'));
    // A call in flight keeps the node's link open through the hand-over (a login session: not capped).
    void w.hub.rpc('n1', 'session.spawn', { accountId: 'a2', cwd: '/w', role: 'login' }, 4000).catch(() => undefined);
    await arrived(node, 'session.spawn');
    await full;
    w.hub.standby();
    node.send({ t: 'session', session: session('s-other', 'a1', { state: 'exited' }) });
    await node.heard();
    await sleep(200); // for a handoff, which must not come
    assert.equal(node.calls.filter((c) => c.method === 'session.handoff').length, 0, 'not while on standby');
    w.hub.activate();
    await arrived(node, 'session.handoff');
    await sleep(300); // for a second one, which must not come
    assert.deepEqual(node.calls.filter((c) => c.method === 'session.handoff').map((c) => c.params.toAccountId), ['a1']);
  } finally { await w.done(); }
});

test('without a cap an account takes any number of sessions (the node keeps its own FLEET_MAX_SESSIONS)', async () => {
  const w = await world();
  try {
    const node = await w.node('idle', { accounts, results: { 'session.spawn': session('s-new', 'a1') } });
    for (let i = 0; i < 3; i++) assert.equal((await call(w, '/api/sessions', { nodeId: 'n1', cwd: '/w', accountId: 'a1' })).status, 200);
    assert.equal(node.calls.filter((c) => c.method === 'session.spawn').length, 3);
    assert.deepEqual([...w.hub.fullAccounts()], []);
  } finally { await w.done(); }
});
});
