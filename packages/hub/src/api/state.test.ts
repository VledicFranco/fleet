// What survives a hub restart (ADR-016): the sessions and accounts of computers that are away, and what the page keeps.
// Every hub here is closed in a `finally`, and a data dir shared by two hubs is removed by `t.after`: a failed assertion
// never leaves a server, a socket or a database open. A test waits for what must happen (`heard`, `left`); a fixed sleep
// is only ever a window for what must not, never shorter than it was.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { WebSocket } from 'ws';
import { Hub } from '../fleet/index.ts';
import { arrived, closeAll, owner, sleep, until, world } from './world.testkit.ts';

const ready = [{ id: 'a2', status: 'ready' }];
/** A data dir several hubs take turns on goes when the test ends, however it ends. */
const removed = (t: TestContext, dir: string) => t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a restarted hub lists an away computer\'s sessions and accounts, offline; what the computer reports then wins', async (t) => {
  const w = await world();
  removed(t, w.dir);
  try {
    const n = await w.node('busy', { accounts: ready });
    n.session('idle', { lastMessage: 'done' });
    await n.heard();
  } finally { await w.done(true); }
  const r = await world(w.dir);
  try {
    assert.equal(r.hub.nodes.get('n1')?.online, false);
    assert.deepEqual([r.hub.sessions.get('s-n1')?.state, r.hub.sessions.get('s-n1')?.lastMessage], ['idle', 'done']);
    assert.equal(r.hub.accounts.get('a2')?.status, 'ready');
    assert.equal(r.hub.reported.has('n1'), false, 'recalled is not reported: whoever needs the truth still waits for it');
    const back = await r.node('busy', { accounts: [] }); // given once the hub has taken its inventory
    assert.equal(r.hub.sessions.get('s-n1')?.state, 'busy');
    assert.equal(r.hub.accounts.has('a2'), false);
    back.forget();
    await back.heard();
    assert.equal(r.hub.sessions.size, 0);
  } finally { await r.done(true); }
  const last = await world(w.dir);
  try {
    assert.equal(last.hub.sessions.size + last.hub.accounts.size, 0, 'forgotten on disk too');
  } finally { await last.done(); }
});

test('a question is told whole while its computer is here, and kept on disk without what may not be written down', async (t) => {
  const w = await world();
  removed(t, w.dir);
  try {
    const n = await w.node('busy');
    n.session('awaiting-permission', { pendingPermission: { tool: 'mcp__browser__type', summary: '{"text":"hunter2"}', brief: '(text)', at: 'now' } });
    await n.heard();
    assert.equal(w.hub.sessions.get('s-n1')?.pendingPermission?.summary, '{"text":"hunter2"}');
    n.session('awaiting-permission', { pendingPermission: { tool: 'mcp__browser__type', summary: '{"text":"hunter2"}', brief: '(text)', at: 'now' }, lastMessage: 'written later, with what waits' });
    await n.heard();
    await sleep(50); // for what may not be written down to be written late, which it must not be
  } finally { await w.done(true); }
  const r = await world(w.dir);
  try {
    assert.deepEqual([r.hub.sessions.get('s-n1')?.pendingPermission, r.hub.sessions.get('s-n1')?.lastMessage], [{ tool: 'mcp__browser__type', summary: '(text)', at: 'now' }, 'written later, with what waits']);
  } finally { await r.done(); }
});

test('a session recalled as out of usage is still rotated when its computer first reports it so', async (t) => {
  const accounts = [{ id: 'a2', status: 'ready' }];
  const w = await world(undefined, null, undefined, { rotateResumePrompt: '' });
  removed(t, w.dir);
  try {
    await w.node('limited', { accounts }); // given once the hub has taken its inventory
  } finally { await w.done(true); }
  const r = await world(w.dir, null, undefined, { rotateResumePrompt: '' });
  try {
    assert.equal(r.hub.sessions.get('s-n1')?.state, 'limited');
    const n = await r.node('limited', { accounts: [...accounts, { id: 'a3', status: 'ready' }] });
    await arrived(n, 'session.handoff');
    // The hub has taken the node's answer and all it sent; then a while longer for a second handoff, which must not come
    // (a wait for what must not happen: a slow computer can only make it see less, never fail a good hub).
    await n.heard();
    await sleep(100);
    assert.equal(n.calls.filter((c) => c.method === 'session.handoff').length, 1);
  } finally { await r.done(); }
});

test('a release: the new hub reads the registry again when it gets the port, and the old one writes nothing on standby', async (t) => {
  const old = await world();
  removed(t, old.dir);
  let next: Awaited<ReturnType<typeof world>> | undefined;
  try {
    await old.node('busy'); // given once the hub has taken its inventory
    next = await world(old.dir); // started for its canary while the old one serves
    const n = await old.node('busy', { nodeId: 'n1' });
    n.session('idle');
    await n.heard();
    await sleep(50); // for the new hub to take it up before it has the port, which it must not
    assert.equal(next.hub.sessions.get('s-n1')?.state, 'busy');
    next.hub.activate();
    assert.equal(next.hub.sessions.get('s-n1')?.state, 'idle');
    old.hub.standby();
    (old.hub as unknown as { setSession(s: unknown): void }).setSession({ ...old.hub.sessions.get('s-n1')!, state: 'exited' });
    next.hub.activate();
    assert.equal(next.hub.sessions.get('s-n1')?.state, 'idle');
  } finally { try { await old.done(true); } finally { await next?.done(); } }
});

test('what Lysica has not heard of a release, and what the live one changed, survive a restart of the hub', async (t) => {
  const [A, B] = ['a'.repeat(40), 'b'.repeat(40)];
  const changes = { subjects: ['One change'], total: 1, dropped: 0 };
  const w = await world();
  removed(t, w.dir);
  let untold: ReturnType<typeof w.hub.news.untold>;
  try {
    w.hub.news.live(B, A, changes);
    w.hub.news.behind(B, 'alpha', 'it exited');
    w.hub.news.back(B, A, 'it kept dying');
    w.hub.news.live(B, A, changes);
    untold = w.hub.news.untold();
    assert.deepEqual(untold.map((n) => n.kind), ['live', 'behind', 'back', 'live']);
  } finally { await w.done(true); }
  const r = await world(w.dir);
  try {
    assert.deepEqual(r.hub.news.untold(), untold);
    assert.deepEqual(r.hub.news.changesOf(B), changes);
    assert.equal(r.hub.news.changesOf(A), null, 'only of the release that is live');
    r.hub.news.live(B, A, changes);
    assert.equal(r.hub.news.untold().length, 4, 'live already: no news after a restart either');
  } finally { await r.done(); }
});

test('a computer linked for longer than the recall limit is still recalled after the hub is killed; one gone that long is dropped', async () => {
  const w = await world();
  const others: Hub[] = [];
  try {
    await w.node('busy', { accounts: ready }); // given once the hub has taken its inventory
    const recall = (w.hub as unknown as { recall: { touch(now?: number): void } }).recall;
    const later = Date.now() + 40 * 86_400_000;
    w.db.saveNode({ ...w.hub.nodes.get('n1')!, lastSeen: new Date(Date.now() - 40 * 86_400_000).toISOString() });
    const none = new Hub(w.db, w.hub.cfg);
    others.push(none);
    assert.equal(none.sessions.size, 0);
    recall.touch();
    const some = new Hub(w.db, w.hub.cfg);
    others.push(some);
    assert.equal(some.sessions.size, 1, 'the hourly record counts as seen');
    (some as unknown as { recall: typeof recall }).recall.touch(later);
    assert.equal(w.db.state('registry.sessions', (v) => v).count(), 0);
  } finally {
    // One hub that cannot close leaves no other open.
    await closeAll(...others.map((h) => () => h.closeAll()), () => w.done());
  }
});

test('a registry that cannot be saved does not stop the hand-over to a new release', async () => {
  const w = await world();
  try {
    const n = await w.node('busy');
    n.session('busy', { preview: 'waits for the timer' });
    await n.heard();
    const recall = (w.hub as unknown as { recall: { storedSessions: { set(): void } } }).recall;
    recall.storedSessions.set = () => { throw new Error('database is locked'); };
    w.hub.standby();
    assert.equal(w.hub.handingOver, true);
  } finally { await w.done(); }
});

test('after a rollback the hub drops what the new one saw removed', async () => {
  const old = await world();
  try {
    const n = await old.node('busy');
    assert.equal(old.hub.sessions.size, 1, 'the session is there to be dropped');
    old.hub.standby();
    n.close();
    // Until the hub has seen the link close, the node still counts as reporting, and its session stays.
    await n.left();
    old.db.state('registry.sessions', (v) => v).delete('s-n1');
    old.hub.activate();
    assert.equal(old.hub.sessions.size, 0);
  } finally { await old.done(); }
});

test('a page that asks its socket for a word gets one on it', async () => {
  const w = await world();
  try {
    const { base, cookie } = await owner(w);
    const ws = new WebSocket(`ws://${base}/ws`, { headers: { cookie } });
    const said: string[] = [];
    ws.on('message', (d) => { said.push((JSON.parse(String(d)) as { t: string }).t); });
    await once(ws, 'open');
    ws.send(JSON.stringify({ t: 'ping' }));
    await until('the hub to answer the ping', () => said.includes('pong'));
    assert.deepEqual(said, ['fleet', 'words', 'pong']);
    ws.close();
  } finally { await w.done(); }
});

test('what the page keeps: the owner\'s only, checked, and there after a restart', async (t) => {
  const w = await world();
  removed(t, w.dir);
  const call = async (x: Awaited<ReturnType<typeof world>>, method: string, p: string, body?: unknown) => {
    const { base, cookie } = await owner(x);
    const res = await fetch(`http://${base}${p}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() as { values?: unknown } };
  };
  try {
    assert.equal((await call(w, 'PUT', '/api/state/ns.model', { value: 'opus' })).status, 200);
    assert.equal((await call(w, 'PUT', '/api/state/seen', { value: 0 })).status, 200);
    assert.equal((await call(w, 'PUT', '/api/state/seen', {})).status, 400);
    assert.equal((await call(w, 'PUT', '/api/state/..%2Fx', { value: 1 })).status, 400);
    assert.equal((await call(w, 'PUT', '/api/state/big', { value: 'x'.repeat(17_000) })).status, 400);
    // A-25 AC-8: which reply of hers they saw last only moves forward, and never past the log's end.
    const sees = async (value: unknown) => { const { status } = await call(w, 'PUT', '/api/state/lysica.seen', { value }); return [status, w.db.ownerSaw()]; };
    const replies = Array.from({ length: 3 }, () => w.db.addEvent({ at: 'x', sessionId: 'l', kind: 'hook.Stop', data: { lastMessage: 'x' } }).id);
    assert.deepEqual([w.db.ownerSaw(), await sees(replies[1]), await sees(replies[0]), await sees(replies[2])], [0, [200, replies[1]], [200, replies[1]], [200, replies[2]]]);
    assert.deepEqual([await sees(9_999_999), w.db.newest() < 9_999_999, await sees('x'), await sees(-1)], [[200, w.db.newest()], true, [400, w.db.newest()], [400, w.db.newest()]]);
    assert.equal((await call(w, 'DELETE', '/api/state/lysica.seen')).status, 200);
  } finally { await w.done(true); }
  const r = await world(w.dir);
  try {
    assert.deepEqual((await call(r, 'GET', '/api/state')).body.values, { 'ns.model': 'opus', seen: 0 });
    assert.equal((await call(r, 'DELETE', '/api/state/seen')).status, 200);
    assert.deepEqual((await call(r, 'GET', '/api/state')).body.values, { 'ns.model': 'opus' });
  } finally { await r.done(true); }
});
