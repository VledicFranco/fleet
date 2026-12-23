// What reaches the hub over its links, on the real hub and its database: a message, or a part of one, that this version cannot read costs
// itself alone, and the log says which kind and which fields, never what stood in them.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION, type SessionInfo } from '@fleet/protocol';
import { owner, until, world } from './world.testkit.ts';

/** The lines the hub writes into its log from now on. */
function logged(t: TestContext): string[] {
  const lines: string[] = [];
  t.mock.method(console, 'error', (...a: unknown[]) => { lines.push(a.join(' ')); });
  return lines;
}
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
