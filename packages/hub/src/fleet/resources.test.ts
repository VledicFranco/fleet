// The hub's side of what sessions take (O-12): a reading holds for 2 minutes, and a node that says it has no room is taken
// at its word until a session it counted stops.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ResourceReading, SessionInfo } from '@fleet/protocol';
import { LatestResources } from './resources.ts';

const full = 'node memory cap reached: its sessions take 900 MB and may take 800 MB together (FLEET_MAX_MEMORY_MB)';
const reading = (refuses?: string | null): ResourceReading => ({
  at: '2026-01-01T00:00:00.000Z', tookMs: 6,
  node: { memMb: 9000, totalMb: 16_000, cpuPct: 210, cores: 8, sessionsMb: 900, limitMb: 800, ...(refuses === undefined ? {} : { refuses }) },
  sessions: ['a', 'b'].map((sessionId) => ({ sessionId, memMb: 450, cpuPct: 35, procs: 4 })),
});
const session = (id: string, state: SessionInfo['state'] = 'busy') => ({ id, nodeId: 'n1', state }) as SessionInfo;

test('a reading without another after it is dropped after 2 minutes, and what it said of new workers with it', (t) => {
  const real = performance.now.bind(performance);
  let later = 0;
  t.mock.method(performance, 'now', () => real() + later);
  const r = new LatestResources(new Map([['a', session('a')], ['b', session('b')]]));
  r.take('n1', reading(full));
  later = 119_000;
  assert.deepEqual([r.latest().map((n) => n.nodeId), r.refuses('n1')], [['n1'], full]);
  later = 121_000;
  assert.deepEqual([r.latest(), r.refuses('n1')], [[], null]);
  r.take('n1', reading(full));
  assert.equal(r.latest().length, 1);
});

test('a node that says it has no room has none until it says otherwise, a session it counted stops, or its link closes', () => {
  const sessions = new Map([['a', session('a')], ['b', session('b')]]);
  const r = new LatestResources(sessions);
  assert.equal(r.refuses('n1'), null, 'it has said nothing: only asking tells');
  r.take('n1', reading(full));
  assert.equal(r.refuses('n1'), full);
  sessions.set('b', session('b', 'exited'));
  assert.equal(r.refuses('n1'), null, 'one exited: there may be room');
  sessions.delete('b');
  assert.equal(r.refuses('n1'), null, 'or is gone altogether');
  sessions.set('b', session('b'));
  for (const none of [null, undefined]) { r.take('n1', reading(none)); assert.equal(r.refuses('n1'), null); }
  r.take('n1', reading(full));
  r.gone('n1');
  assert.equal(r.refuses('n1'), null);
});

test('O-12 AC-1: what the page is told of a node agrees with what a task is told: a session that stopped is out of the sum and takes the refusal with it, unless the limit cannot be read', () => {
  const sessions = new Map([['a', session('a')], ['b', session('b')]]);
  const r = new LatestResources(sessions);
  const told = () => { const { node } = r.latest()[0]; return [node.sessionsMb, node.refuses, r.refuses('n1')]; };
  r.take('n1', reading(full));
  assert.deepEqual(told(), [900, full, full]);
  sessions.set('b', session('b', 'exited'));
  assert.deepEqual(told(), [450, null, null]);
  const unread = 'node memory cap unreadable: 4gb', bad = reading(unread);
  r.take('n1', { ...bad, node: { ...bad.node, limitMb: null } });
  assert.deepEqual(told(), [450, unread, unread]);
});

test('O-12 AC-2: a session that stopped lifts no refusal while what the others take is still past the limit', () => {
  const sessions = new Map(['a', 'b', 'c'].map((id) => [id, session(id)]));
  const r = new LatestResources(sessions), base = reading(full);
  r.take('n1', { ...base, node: { ...base.node, sessionsMb: 6400, limitMb: 4000 }, sessions: [['a', 3000], ['b', 3000], ['c', 400]].map(([sessionId, memMb]) => ({ sessionId: String(sessionId), memMb: Number(memMb), cpuPct: 1, procs: 1 })) });
  const told = () => { const { node } = r.latest()[0]; return [node.sessionsMb, node.refuses, r.refuses('n1')]; };
  sessions.set('c', session('c', 'exited'));
  assert.deepEqual(told(), [6000, full, full]);
  sessions.set('b', session('b', 'exited'));
  assert.deepEqual(told(), [3000, null, null]);
});
