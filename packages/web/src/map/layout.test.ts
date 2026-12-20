// The live map's layout: where everything stands and how each edge reads. Pure, so it is tested without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { fleetGraph, SIZE, type Spot } from './layout.ts';

const node = (id: string, online = true): NodeInfo => ({ id, name: id, hostname: `${id}.local`, online, roots: [], claudeVersion: '2.1.999', lastSeen: '2026-01-01T00:00:00Z' } as unknown as NodeInfo);
const session = (id: string, nodeId: string, state: SessionInfo['state'], more: Partial<SessionInfo> = {}): SessionInfo => ({
  id, name: id, nodeId, accountId: 'acc', role: 'worker', state, cwd: `/repos/${id}`, createdAt: `2026-01-01T00:00:0${id.length}Z`,
  updatedAt: '2026-01-01T00:00:00Z', ...more,
} as unknown as SessionInfo);
const accounts = [{ id: 'acc', name: 'personal' }] as unknown as AccountInfo[];
const none = new Map<string, number>();

const box = (s: Spot) => ({ ...s, ...(s.kind === 'lysica' ? SIZE.lysica : s.kind === 'computer' ? SIZE.computer : SIZE.session) });
const overlap = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('map layout: Lysica at the centre, computers on both sides, sessions beside their computer, nothing overlapping', () => {
  const sessions = [
    session('a', 'one', 'busy'), session('bb', 'one', 'idle'), session('ccc', 'one', 'idle'),
    session('dddd', 'two', 'idle'), session('eeeee', 'three', 'busy'), session('ffffff', 'three', 'idle'),
  ];
  const g = fleetGraph([node('one'), node('two'), node('three')], sessions, accounts, none);
  const boxes = g.spots.map(box);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.equal(overlap(boxes[i], boxes[j]), false, `${boxes[i].id} overlaps ${boxes[j].id}`);
  const lysica = boxes.find((b) => b.kind === 'lysica')!;
  assert.deepEqual([lysica.x + lysica.w / 2, lysica.y + lysica.h / 2], [0, 0]);
  const computers = g.spots.filter((s) => s.kind === 'computer');
  // By name, right and left in turn: a session starting or ending never moves a computer to the other side.
  assert.deepEqual(computers.map((c) => [c.id, c.side]).sort(), [['n-one', 'right'], ['n-three', 'left'], ['n-two', 'right']]);
  const fewer = fleetGraph([node('one'), node('two'), node('three')], sessions.slice(0, 1), accounts, none);
  assert.deepEqual(fewer.spots.filter((s) => s.kind === 'computer').map((c) => [c.id, c.side]).sort(), computers.map((c) => [c.id, c.side]).sort());
  for (const s of g.spots) {
    if (s.kind !== 'session') continue;
    const mine = computers.find((c) => c.id === `n-${s.session.nodeId}`)!;
    assert.equal(s.side, mine.side);
    assert.ok(s.side === 'right' ? s.x > mine.x : s.x < mine.x, `${s.id} is beyond its computer`);
    assert.equal(s.account, 'personal');
  }
  assert.equal(g.links.length, computers.length + sessions.length);
});

test('map edges: work moves, a session that needs the owner turns its whole path amber, an offline computer carries nothing', () => {
  const perm = { tool: 'Write', summary: 'x.txt' } as SessionInfo['pendingPermission'];
  const g = fleetGraph(
    [node('one'), node('two'), node('gone', false)],
    [session('a', 'one', 'busy'), session('bb', 'one', 'awaiting-permission', { pendingPermission: perm }), session('ccc', 'two', 'busy'),
      session('dddd', 'two', 'limited'), session('eeeee', 'gone', 'busy')],
    accounts, new Map([['ccc', 2]]),
  );
  const flow = (id: string) => g.links.find((l) => l.id === id)!.flow;
  assert.equal(flow('l-a'), 'busy');
  assert.equal(flow('l-bb'), 'waiting');
  assert.equal(flow('l-one'), 'waiting', 'the computer shows the most urgent thing on it');
  assert.equal(flow('l-ccc'), 'waiting', "Lysica's suggestions waiting on a session need the owner too");
  assert.equal(flow('l-dddd'), 'limited');
  assert.equal(flow('l-two'), 'waiting');
  assert.equal(flow('l-gone'), 'off');
  assert.equal(flow('l-eeeee'), 'off');
});

test('map edges: a computer whose Claude Code is blocked needs the owner, while it is online', () => {
  const blocked = (id: string, online = true) => ({ ...node(id, online), claudeBlocked: 'Claude Code 3.0.0 is blocked' });
  const g = fleetGraph([blocked('one'), blocked('two', false)], [], accounts, none);
  assert.deepEqual(g.links.map((l) => [l.id, l.flow]), [['l-one', 'waiting'], ['l-two', 'off']]);
});

test('map layout: an empty fleet is Lysica alone; a session whose computer is unknown is left out', () => {
  const g = fleetGraph([], [session('a', 'nowhere', 'busy')], accounts, none);
  assert.deepEqual(g.spots.map((s) => s.kind), ['lysica']);
  assert.equal(g.links.length, 0);
});
