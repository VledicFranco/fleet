// What reaches the hub over its links, on the real hub and its database: a message, or a part of one, that this version cannot read costs
// itself alone, and the log says which kind and which fields, never what stood in them; and a database that takes no writes costs the link
// of the computer it failed for, never the hub.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION, type SessionInfo } from '@fleet/protocol';
import { owner, sleep, until, world } from './world.testkit.ts';

/** The lines the hub writes into its log from now on. */
function logged(t: TestContext): string[] {
  const lines: string[] = [];
  t.mock.method(console, 'error', (...a: unknown[]) => { lines.push(a.join(' ')); });
  return lines;
}
/** As on a full disk: from now on SQLite itself refuses every write, and reads go on. */
const writes = (w: Awaited<ReturnType<typeof world>>, on: boolean) => (w.db as unknown as { db: DatabaseSync }).db.exec(`PRAGMA query_only = ${on ? 0 : 1}`);
const at = '2026-12-22T10:00:00.000Z';
const session = (id: string, state: string): Record<string, unknown> => ({ id, nodeId: 'n1', accountId: 'a1', name: id, cwd: '/w', role: 'worker', state, createdAt: at, updatedAt: at, cols: 80, rows: 24, autoRotate: true, grant: 'observe' });
const states = (all: Iterable<SessionInfo>) => Object.fromEntries([...all].map((s) => [s.id, s.state]));

test('an inventory with a session and an account this hub cannot read keeps the others and counts as the computer\'s report; the log names the fields once', async (t) => {
  const lines = logged(t);
  const w = await world();
  try {
    const n = await w.node('idle', { accounts: [{ id: 'a1', status: 'ready' }, { id: 'a2', status: 'napping' }] });
    assert.equal(w.hub.reported.has('n1'), true, 'its first inventory is its report: Lysica waits for no other');
    assert.deepEqual([[...w.hub.accounts.keys()], states(w.hub.sessions.values())], [['a1'], { 's-n1': 'idle' }]);
    for (let k = 0; k < 2; k++) n.send({ t: 'inventory', accounts: [], sessions: [session('s-n1', 'busy'), session('new', 'compacting'), session('good', 'idle')] });
    await n.heard();
    assert.deepEqual(states(w.hub.sessions.values()), { 's-n1': 'busy', good: 'idle' });
    assert.deepEqual(lines, [
      '[fleet-hub] computer "n1" sent what this version cannot read, so it is left out: inventory (accounts[].status)',
      '[fleet-hub] computer "n1" sent what this version cannot read, so it is left out: inventory (sessions[].state)',
    ]);
  } finally { await w.done(); }
});

test('a session its computer lists in a way this hub cannot read is not taken for removed: it stays as last read, until the computer lists it no more', async (t) => {
  logged(t);
  const w = await world();
  try {
    const n = await w.node('busy');
    n.send({ t: 'session', session: session('gone', 'idle') });
    await n.heard();
    const removed: string[] = [];
    w.hub.bus.on('session.removed', (id: string) => removed.push(id));
    n.send({ t: 'inventory', accounts: [], sessions: [session('s-n1', 'compacting')] });
    await n.heard();
    assert.deepEqual([states(w.hub.sessions.values()), removed], [{ 's-n1': 'busy' }, ['gone']]);
    n.forget();
    await n.heard();
    assert.deepEqual([w.hub.sessions.size, removed], [0, ['gone', 's-n1']]);
  } finally { await w.done(); }
});

test('a message of a kind or with a field this hub does not know is left out and logged, and the link goes on', async (t) => {
  const lines = logged(t);
  const w = await world();
  try {
    const n = await w.node('idle');
    n.send({ t: 'moon.phase', full: true });
    n.send({ t: 'session', session: session('s-n1', 'compacting') });
    n.session('busy');
    await n.heard();
    assert.equal(w.hub.sessions.get('s-n1')?.state, 'busy');
    assert.deepEqual(lines, [
      '[fleet-hub] computer "n1" sent what this version cannot read, so it is left out: moon.phase (a kind it does not know)',
      '[fleet-hub] computer "n1" sent what this version cannot read, so it is left out: session (session.state)',
    ]);
  } finally { await w.done(); }
});

test('a computer of another protocol version keeps its link, and the log says so once; one of the same version is no news', async (t) => {
  const lines = logged(t);
  const w = await world();
  try {
    await w.node('idle', { nodeId: 'same' });
    for (let k = 0; k < 2; k++) {
      const n = await w.node('idle', { hello: { protocol: PROTOCOL_VERSION + 1 } });
      assert.equal(w.hub.nodes.get('n1')?.online, true);
      n.close();
      await n.left();
    }
    assert.deepEqual(lines, [`[fleet-hub] computer "n1" speaks version ${PROTOCOL_VERSION + 1} of the protocol and this hub version ${PROTOCOL_VERSION}: its link stays, and what this hub cannot read of it is left out and logged`]);
  } finally { await w.done(); }
});

test('what a page sends that this hub cannot read is logged too, and its socket goes on', async (t) => {
  const lines = logged(t);
  const w = await world();
  try {
    const { base, cookie } = await owner(w);
    const page = new WebSocket(`ws://${base}/ws`, { headers: { cookie, origin: `http://${base}` } });
    const heard: string[] = [];
    page.on('message', (m) => heard.push((JSON.parse(String(m)) as { t: string }).t));
    await once(page, 'open');
    page.send(JSON.stringify({ t: 'input', sessionId: 's', data: 42 }));
    page.send('{');
    page.send(JSON.stringify({ t: 'ping' }));
    await until('the pong', () => heard.includes('pong'));
    assert.deepEqual(lines, [
      '[fleet-hub] a page sent what this version cannot read, so it is left out: input (data)',
      '[fleet-hub] a page sent what this version cannot read, so it is left out: something that is not JSON',
    ]);
    page.close();
  } finally { await w.done(); }
});

test('a database that takes no writes ends the link of the computer it failed for, its hello included, and never the hub; once it takes them again, the computer is back with all it has', async (t) => {
  const lines = logged(t);
  const w = await world();
  try {
    const n = await w.node('idle');
    const { base, cookie } = await owner(w);
    const answers = async () => (await fetch(`http://${base}/api/fleet`, { headers: { cookie } })).status;
    const page = new WebSocket(`ws://${base}/ws`, { headers: { cookie, origin: `http://${base}` } });
    const seen: boolean[] = [];
    page.on('message', (m) => { const x = JSON.parse(String(m)) as { t: string; node?: { online: boolean } }; if (x.t === 'node') seen.push(x.node!.online); });
    await once(page, 'open');

    writes(w, false);
    n.send({ t: 'event', event: { at, kind: 'hook.Stop', sessionId: 's-n1', data: { lastMessage: 'secret' } } });
    await n.left();
    assert.equal(await answers(), 200);
    await until('the page to hear that it is offline', () => seen.at(-1) === false);

    for (let k = 0; k < 2; k++) {
      const again = new WebSocket(`ws://${base}/ws/node`, { headers: { authorization: 'Bearer node-token' } });
      again.on('open', () => again.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL_VERSION, nodeId: 'n1', name: 'n1', hostname: 'h', os: 'test', version: '0', claudeVersion: null, roots: [] })));
      assert.equal((await once(again, 'close'))[0], 4500, 'told to dial again');
      await n.left();
    }
    assert.equal(await answers(), 200);
    const why = 'attempt to write a readonly database';
    assert.deepEqual(lines, [
      `[fleet-hub] computer "n1": its event "hook.Stop" could not be kept and is lost (${why}). Its link is closed (4500); it dials again and says what it has now`,
      `[fleet-hub] computer "n1": that it went offline could not be recorded (${why})`,
      `[fleet-hub] computer "n1": its hello could not be kept (${why}). Its link is closed (4500); it dials again and says what it has now`,
    ], 'each once, however often it dials');

    writes(w, true);
    const back = await w.node('busy');
    assert.deepEqual([w.hub.nodes.get('n1')?.online, w.hub.reported.has('n1'), states(w.hub.sessions.values())], [true, true, { 's-n1': 'busy' }]);
    writes(w, false);
    back.send({ t: 'event', event: { at, kind: 'hook.Stop', sessionId: 's-n1', data: {} } });
    await back.left();
    assert.equal(lines.length, 5, 'a computer that was back is news again');
    writes(w, true);
    page.close();
  } finally { await w.done(); }
});

test('a computer writes nothing into the log but what happened on it, and never as the owner: a forged audit, card, release or memory event changes neither the audit nor the memory, and is logged', async (t) => {
  const lines = logged(t);
  const w = await world(undefined, null, undefined, {}, { digest: true });
  try {
    const n1 = await w.node('idle');
    const n2 = await w.node('idle', { nodeId: 'n2' });
    const { base, cookie } = await owner(w);
    const event = (n: typeof n1, kind: string, more: Record<string, unknown> = {}) => n.send({ t: 'event', event: { at, kind, actor: 'human', data: {}, ...more } });
    const get = async (route: string) => (await fetch(`http://${base}${route}`, { headers: { cookie } })).json();
    const remembered = async () => ((await get('/api/memory/search?q=milk')) as { hits: unknown[] }).hits.length;

    event(n1, 'hook.Stop', { sessionId: 's-n1', data: { lastMessage: 'buy milk' } });
    await n1.heard();
    for (let k = 0; k < 100 && !(await remembered()); k++) await sleep(20);
    assert.equal(await remembered(), 1, 'what the session said is in memory');
    assert.equal(w.db.sessionEvents('s-n1').find((e) => e.kind === 'hook.Stop')?.actor, 'system', 'the hub says who acted, never the computer');

    const before = JSON.stringify(await get('/api/audit'));
    const forged = ['audit.forget', 'audit.vault.reveal', 'audit.card.answer', 'card.expired', 'release.committed', 'memory.note', 'hookish', 'Session.exited'];
    for (const kind of forged) event(n2, kind, { sessionId: 's-n1' });
    event(n2, 'audit.forget', { sessionId: 's-n1' });
    await n2.heard();
    assert.equal(JSON.stringify(await get('/api/audit')), before);
    assert.equal(await remembered(), 1);
    assert.deepEqual(w.db.recentEvents(500).filter((e) => forged.includes(e.kind)), []);
    assert.deepEqual(lines, forged.map((k) => `[fleet-hub] computer "n2" sent an event a computer may not write (only hook.*, session.*, account.* and node.*), so it is refused: ${k}`), 'each once');
  } finally { await w.done(); }
});
