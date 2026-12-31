// NodeLinks: a link replaced by a newer one for the same node reports nothing more (a late, out-of-date inventory or
// screen on it must not reach the hub), yet answers on it still settle its calls, and those left fail when it closes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import type { WebSocket } from 'ws';
import { NodeLinks } from './nodes.ts';

class FakeWs extends EventEmitter {
  closed: number | null = null;
  readyState = 1;
  sent: { id?: number }[] = [];
  send(m: string): void { this.sent.push(JSON.parse(m) as { id?: number }); }
  pings: string[] = [];
  ping(mark = ''): void { this.pings.push(mark); }
  terminate(): void { this.close(1006); }
  close(code: number): void { this.closed = code; this.emit('close'); }
  say(m: unknown): void { this.emit('message', Buffer.from(JSON.stringify(m)), false); }
}

const hello = { t: 'hello', protocol: 1, nodeId: 'n1', name: 'n1', hostname: 'h', os: 'linux', version: '0', claudeVersion: null, roots: [] };

test('a replaced node link is ignored: only the current link reports', () => {
  const said: string[] = [];
  const links = new NodeLinks({ hello: () => said.push('hello'), message: (_n, m) => said.push(m.t), frame: () => {}, closed: () => said.push('closed') }, 60_000, (n) => n);
  const a = new FakeWs();
  const b = new FakeWs();
  links.accept(a as unknown as WebSocket);
  try {
    a.say(hello);
    links.accept(b as unknown as WebSocket);
    // a's close is not delivered at once by a real socket: keep it open to model a buffered late message.
    a.close = (code: number) => { a.closed = code; };
    b.say(hello);
    assert.equal(a.closed, 4409);
    a.say({ t: 'inventory', accounts: [], sessions: [] });
    assert.deepEqual(said, ['hello', 'hello'], 'the old link\'s late inventory is dropped');
    b.say({ t: 'inventory', accounts: [], sessions: [] });
    assert.deepEqual(said, ['hello', 'hello', 'inventory']);
  } finally {
    for (const w of [a, b]) w.emit('close');
  }
});

test('what a call answers is taken in its place among the node\'s messages, not after those that came with it', async () => {
  const heard: string[] = [];
  const links = new NodeLinks({ hello: () => {}, message: (_n, m) => heard.push(m.t === 'session' ? m.session.state : m.t), frame: () => {}, closed: () => {} }, 60_000, (n) => n);
  const a = new FakeWs();
  links.accept(a as unknown as WebSocket);
  a.say(hello);
  const started = links.rpc('n1', 'session.spawn', {} as never, 60_000, (s) => heard.push(s.state));
  const { id } = a.sent.find((m) => typeof m.id === 'number')!;
  // Both in one read of the socket: a promise is heard after the second.
  a.say({ t: 'rpc.result', id, ok: true, result: { id: 's', state: 'spawning' } });
  a.say({ t: 'session', session: { id: 's', nodeId: 'n1', accountId: 'a', name: 'w', cwd: '/w', role: 'worker', state: 'idle', createdAt: 't', updatedAt: 't', cols: 80, rows: 24, autoRotate: false, grant: 'observe' } });
  assert.equal((await started).state, 'spawning');
  assert.deepEqual(heard, ['spawning', 'idle'], 'the newest is the last');
  a.emit('close');
});

test('a call made before a reconnect is settled by its answer on the new link, never another call\'s', async () => {
  const frames: number[] = [];
  const links = new NodeLinks({ hello: () => {}, message: () => {}, frame: () => frames.push(1), closed: () => {} }, 60_000, (n) => n);
  const a = new FakeWs();
  const b = new FakeWs();
  links.accept(a as unknown as WebSocket);
  try {
    a.say(hello);
    const spawn = links.rpc('n1', 'session.kill', { sessionId: 'spawn-like' }, 60_000);
    const spawnId = a.sent.find((m) => typeof m.id === 'number')!.id;
    // The node redials (same daemon); the old link is replaced and kept open a moment, as a real socket is.
    links.accept(b as unknown as WebSocket);
    a.close = (code: number) => { a.closed = code; };
    b.say(hello);
    a.emit('message', Buffer.from([1, 2]), true);
    assert.deepEqual(frames, [], 'no screen from the replaced link');
    // An answer still on the replaced link settles its own call too.
    const early = links.rpc('n1', 'session.kill', { sessionId: 'e' }, 60_000);
    const earlyId = b.sent.filter((m) => typeof m.id === 'number').at(-1)!.id;
    a.say({ t: 'rpc.result', id: earlyId, ok: true, result: { early: true } });
    assert.deepEqual(await early, { early: true });
    const kill = links.rpc('n1', 'session.kill', { sessionId: 'k' }, 60_000);
    const killId = b.sent.filter((m) => typeof m.id === 'number').at(-1)!.id;
    assert.notEqual(killId, spawnId, 'ids are unique across links');
    // The node answers the first call on its current link.
    b.say({ t: 'rpc.result', id: spawnId, ok: true, result: { first: true } });
    assert.deepEqual(await spawn, { first: true }, 'the answer settles its own call');
    let killDone = false;
    void kill.then(() => { killDone = true; }, () => { killDone = true; });
    await new Promise((r) => setImmediate(r));
    assert.equal(killDone, false, 'the other call is not settled by it');
    a.emit('close');
    await new Promise((r) => setImmediate(r));
    assert.equal(killDone, false, 'the replaced link closing fails nothing: the node is still there');
    b.emit('close');
    await assert.rejects(kill, (e: Error & { status?: number }) => e.status === 503, 'its last link closed: fails at once');
  } finally {
    for (const w of [a, b]) w.emit('close');
  }
});

test('ids stay unique across a hub restart: an answer to the old hub\'s call settles nothing on the new hub', async () => {
  const ev = { hello: () => {}, message: () => {}, frame: () => {}, closed: () => {} };
  const oldHub = new NodeLinks(ev, 60_000, (n) => n);
  const a = new FakeWs();
  oldHub.accept(a as unknown as WebSocket);
  a.say(hello);
  void oldHub.rpc('n1', 'session.kill', { sessionId: 'old' }, 60_000).catch(() => {});
  const oldId = a.sent.find((m) => typeof m.id === 'number')!.id;
  a.emit('close');
  // The restarted hub starts at a later millisecond (wait until the clock has really moved on).
  const started = Date.now();
  while (Date.now() <= started) await new Promise((r) => setTimeout(r, 1));
  const newHub = new NodeLinks(ev, 60_000, (n) => n);
  const b = new FakeWs();
  newHub.accept(b as unknown as WebSocket);
  try {
    b.say(hello);
    let settled = false;
    const call = newHub.rpc('n1', 'session.kill', { sessionId: 'new' }, 60_000);
    void call.then(() => { settled = true; }, () => { settled = true; });
    const newId = b.sent.find((m) => typeof m.id === 'number')!.id;
    assert.notEqual(newId, oldId);
    b.say({ t: 'rpc.result', id: oldId, ok: true, result: { stale: true } });
    await new Promise((r) => setImmediate(r));
    assert.equal(settled, false, 'the old hub\'s answer settles no call of the new hub');
  } finally {
    b.emit('close');
  }
});

test('an RPC failure says whether the node may have acted: offline never sent it; a timeout or a lost link may have', async () => {
  const links = new NodeLinks({ hello: () => {}, message: () => {}, frame: () => {}, closed: () => {} }, 60_000, (n) => n);
  await assert.rejects(links.rpc('n1', 'session.kill', { sessionId: 's' }, 1_000), (e: { status?: number; unsent?: boolean }) => e.status === 503 && e.unsent === true);
  const a = new FakeWs();
  links.accept(a as unknown as WebSocket);
  a.say(hello);
  await assert.rejects(links.rpc('n1', 'session.kill', { sessionId: 's' }, 5), (e: { status?: number; unsent?: boolean }) => e.status === 504 && e.unsent === false);
  const lost = links.rpc('n1', 'session.kill', { sessionId: 's' }, 60_000);
  a.close(1006);
  await assert.rejects(lost, (e: { status?: number; unsent?: boolean }) => e.status === 503 && e.unsent === false);
});

test('a message the database does not take ends its link with 4500: nothing more is taken from it but answers, and a failed hello is not welcomed', async (t) => {
  t.mock.method(console, 'error', () => {});
  const said: string[] = [];
  const failing = new Set(['session.removed']);
  const take = (what: string) => { said.push(what); if (failing.has(what)) throw Object.assign(new Error('disk full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }); };
  const links = new NodeLinks({ hello: () => take('hello'), message: (_n, m) => take(m.t), frame: () => take('frame'), closed: () => take('closed') }, 60_000, (n) => n);
  const a = new FakeWs();
  a.close = (code: number) => { a.readyState = 2; a.closed = code; }; // as a real socket: closing, with what was on its way still to come
  links.accept(a as unknown as WebSocket);
  a.say(hello);
  const kill = links.rpc('n1', 'session.kill', { sessionId: 'k' }, 60_000);
  a.say({ t: 'session.removed', sessionId: 's' });
  assert.equal(a.closed, 4500);
  a.say({ t: 'inventory', accounts: [], sessions: [] });
  a.emit('message', Buffer.from([1, 2]), true);
  a.say({ t: 'rpc.result', id: a.sent.find((m) => typeof m.id === 'number')!.id, ok: true, result: { ok: true } });
  assert.deepEqual(await kill, { ok: true }, 'what it did is not told as failed');
  failing.add('closed').add('hello');
  a.emit('close');
  assert.deepEqual(said, ['hello', 'session.removed', 'closed']);
  const b = new FakeWs();
  links.accept(b as unknown as WebSocket);
  b.say(hello);
  assert.deepEqual([b.closed, b.sent], [4500, []]);
});

test('a failure of the hub\'s own on a message, a hello or a close is not caught: it ends the hub, so that its keeper gives a broken release back', (t) => {
  const lines: unknown[] = [];
  t.mock.method(console, 'error', (l: unknown) => lines.push(l));
  let broken = '';
  const take = (what: string) => { if (what === broken) (undefined as unknown as { a: { b: 1 } }).a.b; };
  const links = new NodeLinks({ hello: () => take('hello'), message: () => take('message'), frame: () => {}, closed: () => take('closed') }, 60_000, (n) => n);
  const a = new FakeWs();
  links.accept(a as unknown as WebSocket);
  broken = 'hello';
  assert.throws(() => a.say(hello), TypeError);
  broken = '';
  a.emit('close');
  const b = new FakeWs();
  links.accept(b as unknown as WebSocket);
  b.say(hello);
  broken = 'message';
  assert.throws(() => b.say({ t: 'session.removed', sessionId: 's' }), TypeError);
  broken = 'closed';
  assert.throws(() => b.emit('close'), TypeError);
  assert.deepEqual([b.closed, lines], [null, []], 'nor is it told as something the database did');
});

test('of the database\'s errors only those its surroundings cause cost the link alone; wrong SQL or a broken constraint is the hub\'s own failure, and ends it', (t) => {
  t.mock.method(console, 'error', () => {});
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE kept (id TEXT NOT NULL UNIQUE); INSERT INTO kept VALUES (\'a\')');
  let write = () => {};
  const links = new NodeLinks({ hello: () => {}, message: () => write(), frame: () => {}, closed: () => {} }, 60_000, (n) => n);
  /** The close code of a link whose message did `keep`; what the hub throws goes on to whoever runs it. */
  const after = (keep: () => void): number | null => {
    const a = new FakeWs();
    links.accept(a as unknown as WebSocket);
    a.say(hello);
    write = keep;
    try { a.say({ t: 'session.removed', sessionId: 's' }); return a.closed; } finally { write = () => {}; a.emit('close'); }
  };
  try {
    for (const sql of ['INSERT INTO kept (nme) VALUES (1)', 'INSERT INTO kept VALUES (NULL)', 'INSERT INTO kept VALUES (\'a\')']) assert.throws(() => after(() => db.exec(sql)), { code: 'ERR_SQLITE_ERROR' }, sql);
    db.exec('PRAGMA query_only = 1');
    assert.equal(after(() => db.exec('INSERT INTO kept VALUES (\'b\')')), 4500);
    const failing = (errcode?: number) => () => { throw Object.assign(new Error('no'), { code: 'ERR_SQLITE_ERROR', errcode }); };
    // Busy, locked, read-only, an I/O error (a write's, as SQLite says it in full), full, cannot be opened.
    for (const errcode of [5, 6, 8, 10, 10 | (3 << 8), 13, 14]) assert.equal(after(failing(errcode)), 4500, String(errcode));
    for (const errcode of [1, 11, 19, 26, undefined]) assert.throws(() => after(failing(errcode)), { code: 'ERR_SQLITE_ERROR' }, String(errcode));
  } finally { db.close(); }
});

test('O-19 AC-1: a computer that dials again over a link still open here is said to, for it knew first that this one was cut; not over one that is gone, or that the hub was closing itself', () => {
  const said: boolean[] = [];
  const links = new NodeLinks({ hello: (_m, again) => { said.push(again); }, message: () => {}, frame: () => {}, closed: () => {} }, 60_000, (n) => n), all: FakeWs[] = [];
  const dials = () => { const w = new FakeWs(); w.close = (code: number) => { w.closed = code; w.readyState = 2; }; all.push(w); links.accept(w as unknown as WebSocket); w.say(hello); return w; };
  try {
    dials();
    const second = dials();
    second.close(4500);
    const third = dials();
    third.readyState = 3;
    third.emit('close');
    dials();
    assert.deepEqual(said, [false, true, false, false]);
    assert.deepEqual(all.map((w) => w.closed), [4409, 4409, null, null]);
  } finally { for (const w of all) w.emit('close'); }
});

test('O-19 AC-1: how long a computer takes to answer is until the answer to that very ping: one to the heartbeat before it settles nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let now = 500;
  t.mock.method(performance, 'now', () => now);
  const links = new NodeLinks({ hello: () => {}, message: () => {}, frame: () => {}, closed: () => {} }, 60_000, (n) => n), all = ['n1', 'n2', 'n3'].map((nodeId) => { const w = new FakeWs(); links.accept(w as unknown as WebSocket); w.say({ ...hello, nodeId }); return w; });
  try {
    all[2].readyState = 2;
    const asked = links.responding(2000), later = links.responding(3000);
    now += 7;
    all[0].emit('pong', Buffer.alloc(0));
    all[1].emit('pong', Buffer.alloc(0));
    now += 5;
    all[0].emit('pong', Buffer.from(all[0].pings[0]));
    t.mock.timers.tick(2000);
    assert.deepEqual([...await asked], [['n1', 12]]);
    now += 100;
    all[1].emit('pong', Buffer.from(all[1].pings[1]));
    t.mock.timers.tick(1000);
    assert.deepEqual([...await later], [['n2', 112]], 'each ask has its own');
    assert.deepEqual([all.map((w) => w.pings.length), all.map((w) => w.listenerCount('pong'))], [[2, 2, 0], [1, 1, 1]], 'and leaves nobody listening but the heartbeat');
  } finally { for (const w of all) w.emit('close'); }
});
