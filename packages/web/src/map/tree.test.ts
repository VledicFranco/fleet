// What becomes a node on the live map, what folds when there is no room, and where it stands on a wide page and on a
// phone. Pure: nothing here needs a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, NodeInfo, SessionInfo, TaskInfo } from '@fleet/protocol';
import { fleetGraph, scaleFor, type Room } from './graph.ts';
import type { Box, FleetGraph, Spot } from './layout.ts';
import { accountUsage, atDensity, fleetTree } from './tree.ts';

const node = (id: string, more: Partial<NodeInfo> = {}): NodeInfo => ({ id, name: id, hostname: id, online: true, roots: [], ...more } as unknown as NodeInfo);
const account = (id: string, nodeId: string, more: Partial<AccountInfo> = {}): AccountInfo => ({ id, name: id, nodeId, configDir: '', status: 'ready', ...more } as AccountInfo);
let born = 0;
const session = (id: string, nodeId: string, accountId: string, state: SessionInfo['state'] = 'idle', more: Partial<SessionInfo> = {}): SessionInfo => ({
  id, name: id, nodeId, accountId, role: 'worker', state, cwd: `/repos/${id}`, createdAt: new Date(1_700_000_000_000 + born++ * 1000).toISOString(), ...more,
} as unknown as SessionInfo);
const task = (id: number, nodeId: string, status: TaskInfo['status'], sessionId: string | null = null): TaskInfo => ({ id, nodeId, status, sessionId, objective: `objective ${id}`, reason: null } as unknown as TaskInfo);
const none = new Map<string, number>();
const shut = new Set<string>();
const PHONE: Room = { width: 342, height: 660 };
const DESK: Room = { width: 1372, height: 600 };

/** About 5 computers, 4 accounts, 25 sessions and 10 tasks: three sessions and one task wait for the owner. */
function busyFleet() {
  const nodes = ['attic', 'desk', 'laptop', 'server', 'studio'].map((n) => node(n));
  const accounts = [account('home', 'attic'), account('work', 'desk'), account('spare', 'desk', { status: 'depleted' }), account('lab', 'server')];
  const home = ['home', 'work', 'spare', 'lab'], on: Record<string, string> = { home: 'attic', work: 'desk', spare: 'desk', lab: 'server' };
  const states: SessionInfo['state'][] = Array.from({ length: 25 }, (_, i) => (i === 3 || i === 9 ? 'awaiting-permission' : i === 14 ? 'limited' : i % 3 === 0 ? 'busy' : 'idle'));
  const sessions = states.map((st, i) => session(`s${i}`, on[home[i % 4]], home[i % 4], st));
  const tasks = [...[0, 1, 2, 4, 5].map((i) => task(i + 1, sessions[i].nodeId, 'working', `s${i}`)), task(7, 'studio', 'suspended'), ...[8, 9, 10, 11].map((i) => task(i, 'laptop', 'queued'))];
  return { nodes, accounts, sessions, tasks };
}
const draw = (f: ReturnType<typeof busyFleet>, room: Room, open = shut) => fleetGraph(f.nodes, f.sessions, f.accounts, none, f.tasks, room, open);
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Every box apart from the others and inside the map, every node tied to one above it, every line ending on its boxes. */
function wellDrawn(g: FleetGraph) {
  for (let i = 0; i < g.spots.length; i++) {
    const a = g.spots[i];
    assert.ok(a.x >= g.x && a.x + a.w <= g.x + g.width + 0.01 && a.y >= g.y && a.y + a.h <= g.y + g.height + 0.01, `${a.id} is outside the map`);
    for (let j = i + 1; j < g.spots.length; j++) assert.equal(overlap(a, g.spots[j]), false, `${a.id} overlaps ${g.spots[j].id}`);
  }
  assert.equal(new Set(g.spots.map((s) => s.id)).size, g.spots.length);
  assert.equal(new Set(g.links.map((l) => l.id)).size, g.links.length);
  assert.deepEqual(g.links.map((l) => l.to).sort(), g.spots.filter((s) => s.kind !== 'lysica').map((s) => s.id).sort(), 'one edge leads to each node');
  const urgency = g.links.map((l) => ['off', 'idle', 'busy', 'limited', 'waiting'].indexOf(l.flow));
  assert.deepEqual(urgency, [...urgency].sort((a, b) => a - b), 'where lines share a stretch, the urgent one is painted last, on top');
  const spot = new Map(g.spots.map((s) => [s.id, s]));
  const touches = (b: Box, [x, y]: number[]) => x >= b.x - 0.01 && x <= b.x + b.w + 0.01 && y >= b.y - 0.01 && y <= b.y + b.h + 0.01;
  for (const l of g.links) {
    const n = l.path.match(/-?\d+(\.\d+)?/g)!.map(Number);
    assert.ok(touches(spot.get(l.from)!, n.slice(0, 2)) && touches(spot.get(l.to)!, n.slice(-2)), `${l.id} does not join its nodes`);
  }
}

test('map tree: a computer holds its accounts, an account its sessions; a session whose account is gone hangs from the computer', () => {
  const [b, empty] = fleetTree(
    [node('two'), node('one')], [session('x', 'one', 'b'), session('y', 'one', 'gone'), session('z', 'one', 'b')],
    [account('b', 'one'), account('a', 'one')], none, [],
  );
  assert.deepEqual(b.groups.flatMap((g) => g.items.map((i) => i.kind === 'session' && i.place)), ['on b, one', 'on b, one', 'on an account no longer here, one']);
  assert.deepEqual([b.node.id, b.sessions, empty.node.id, empty.groups.length], ['one', 3, 'two', 0]);
  assert.deepEqual(b.groups.map((g) => [g.account?.id ?? null, g.items.map((i) => i.id)]), [['a', []], ['b', ['s-x', 's-z']], [null, ['s-y']]]);
});

test('map tree: each task is said once, on the live session that works on it or on its own beside its computer', () => {
  const tasks = [task(1, 'one', 'working', 'x'), task(2, 'one', 'queued'), task(3, 'one', 'suspended', 'exited'), task(4, 'one', 'suspended', 'y'), task(5, 'nowhere', 'queued')];
  const [b] = fleetTree([node('one')], [session('x', 'one', 'a', 'busy'), session('y', 'one', 'a')], [account('a', 'one')], none, tasks);
  const items = b.groups.flatMap((g) => g.items.map((i) => [g.account?.id ?? null, i.id, i.kind === 'session' ? i.task?.id : null, i.flow]));
  assert.deepEqual(items, [['a', 's-x', 1, 'busy'], ['a', 's-y', 4, 'waiting'], [null, 't-2', null, 'idle'], [null, 't-3', null, 'waiting']]);
  assert.equal(b.flow, 'waiting', 'a task the owner must confirm turns its path amber');
});

test('map accounts: out of usage reddens its own edge, not the path to Lysica; a waiting session on it still shows amber', () => {
  const dry = account('dry', 'one', { status: 'depleted' });
  const [b] = fleetTree([node('one')], [session('x', 'one', 'ok', 'busy')], [dry, account('ok', 'one')], none, []);
  assert.deepEqual([b.flow, ...b.groups.map((g) => g.flow)], ['busy', 'limited', 'busy']);
  const [w] = fleetTree([node('one')], [session('x', 'one', 'dry', 'awaiting-permission')], [dry], none, []);
  assert.equal(w.groups[0].flow, 'waiting');
  const [off] = fleetTree([node('one', { online: false })], [], [dry], none, []);
  assert.deepEqual([off.flow, off.groups[0].flow], ['off', 'off']);
});

test('map accounts: the node says both limits, the fuller first, colours by it, and when a dry one comes back', () => {
  const usage = (weekPct: number | null, sessionPct: number | null) => ({ usage: { weekPct, sessionPct, observedAt: '', source: 'probe' as const } });
  assert.deepEqual(accountUsage(account('a', 'n', usage(40, 91))), { text: '5 h 91% · week 40%', pct: 91, level: 'high' });
  assert.deepEqual(accountUsage(account('a', 'n', usage(72, null))), { text: 'week 72%', pct: 72, level: 'ok' });
  assert.equal(accountUsage(account('a', 'n', usage(0, 0))).level, 'ok');
  assert.deepEqual(accountUsage(account('a', 'n')), { text: 'usage not checked yet', pct: null, level: 'none' });
  assert.equal(accountUsage(account('a', 'n', { status: 'needs-login', ...usage(95, 95) })).text, 'needs login');
  const [b] = fleetTree([node('n')], [], [account('a', 'n', { status: 'needs-login' })], none, []);
  assert.deepEqual([b.groups[0].flow, b.flow], ['waiting', 'idle'], 'only the owner can log in: its own edge says so');
  const back = account('a', 'n', { status: 'depleted', depletedUntil: new Date(Date.now() + 2 * 3600_000 + 5000).toISOString() });
  assert.deepEqual(accountUsage(back), { text: 'out, back in 2h', pct: 100, level: 'out' });
  const out = (more: Partial<NonNullable<AccountInfo['usage']>>, until = back.depletedUntil) => accountUsage({ ...back, depletedUntil: until, usage: { ...usage(60, 30).usage, ...more } }).text;
  assert.equal(out({ weekPct: 100, weekResetsAt: back.depletedUntil }), 'back in 2h · week', 'which limit ran out');
  assert.equal(out({ sessionPct: 100, sessionResetsAt: back.depletedUntil }), 'back in 2h · 5 h');
  assert.equal(out({ weekPct: 100, sessionPct: 100, weekResetsAt: back.depletedUntil }), 'back in 2h · week');
  assert.equal(out({ weekPct: 100, weekResetsText: 'Dec 16 at 10pm (Some/Zone)' }), 'back Dec 16 · week', "what Claude Code said, not Fleet's guess of an hour");
  assert.equal(out({ sessionPct: 100, sessionResetsText: '3:30pm (Some/Zone)' }), 'back 3:30pm · 5 h');
  const days = new Date(Date.now() + 5 * 86400_000 + 5000).toISOString();
  assert.equal(out({ weekPct: 100, weekResetsAt: days }), 'back in 5d · week', 'the guess stays on the account after the real time arrives');
  assert.equal(out({ weekPct: 100, weekResetsAt: '2020-01-01T00:00:00Z', weekResetsText: 'Dec 24 at 10pm' }), 'back Dec 24 · week', 'nor is last week\'s reset this one');
  assert.equal(out({ weekPct: 100 }), 'out, back in 2h', 'a guess names no limit');
  assert.equal(out({ weekPct: 100, weekResetsAt: '2020-01-01T00:00:00Z' }, '2020-01-01T00:00:00Z'), 'out of usage');
  assert.equal(accountUsage({ ...back, depletedUntil: '2020-01-01T00:00:00Z' }).text, 'out of usage', 'a time that passed is not promised');
});

test('map folding: quiet work folds first, working sessions next, and what waits for the owner never does', () => {
  const sessions = [session('a', 'n', 'acc'), session('b', 'n', 'acc', 'busy'), session('c', 'n', 'acc', 'awaiting-permission'), session('d', 'n', 'acc'), session('e', 'n', 'acc', 'limited')];
  const tasks = [task(1, 'n', 'queued'), task(2, 'n', 'queued'), task(3, 'n', 'suspended')];
  const tree = fleetTree([node('n')], sessions, [account('acc', 'n')], none, tasks);
  const ids = (d: Parameters<typeof atDensity>[1], open = shut) => atDensity(tree, d, open)[0].groups.map((g) => g.items.map((i) => i.id));
  assert.equal(atDensity(tree, 'rows', shut), tree);
  assert.deepEqual(ids('quiet-folded'), [['s-b', 's-c', 's-e', 'f-a-acc'], ['t-3', 'f-r-n']]);
  assert.deepEqual(ids('work-folded')[0], ['s-c', 's-e', 'f-a-acc']);
  assert.deepEqual(ids('work-folded', new Set(['a-acc'])), [['s-a', 's-b', 's-c', 's-d', 's-e', 'f-a-acc'], ['t-3', 'f-r-n']], 'opened by the owner: all of it, and the way back');
  const fold = atDensity(tree, 'work-folded', shut)[0].groups.flatMap((g) => g.items).filter((i) => i.kind === 'fold');
  assert.deepEqual(fold.map((f) => [f.busy, f.idle, f.tasks, f.queued, f.flow, f.place]), [[1, 2, 0, 0, 'busy', 'on acc, n'], [0, 0, 2, 2, 'idle', 'on n']], 'the counts are exact, and work under a fold still moves its edge');
  const starting = fleetTree([node('n')], [], [], none, [task(1, 'n', 'working'), task(2, 'n', 'queued')]);
  const [f] = atDensity(starting, 'quiet-folded', shut)[0].groups[0].items;
  assert.deepEqual(f.kind === 'fold' && [f.tasks, f.queued], [2, 1], 'a task whose worker is starting is not called queued');
  // One quiet session is not folded: the count would take the same room and say less.
  const one = fleetTree([node('n')], sessions.slice(0, 3), [account('acc', 'n')], none, []);
  assert.deepEqual(atDensity(one, 'quiet-folded', shut)[0].groups[0].items.map((i) => i.id), ['s-a', 's-b', 's-c']);
});

test('map layout: 5 computers, 4 accounts, 25 sessions and 10 tasks stay within a glance, on a desk and on a phone', () => {
  const f = busyFleet();
  for (const room of [DESK, { width: 1312, height: 600 }, { width: 1311, height: 600 }, { width: 980, height: 600 }, { width: 800, height: 600 }, PHONE, { width: 296, height: 660 }]) {
    const g = draw(f, room);
    wellDrawn(g);
    assert.ok(scaleFor(g, room) >= 0.9, `${room.width}px: text keeps a readable size`);
    const kinds = (k: Spot['kind']) => g.spots.filter((s) => s.kind === k).length;
    assert.deepEqual([kinds('computer'), kinds('account')], [5, 4], 'computers and accounts are always all there');
    for (const id of ['s-s3', 's-s9', 's-s14', 't-7']) assert.ok(g.spots.some((s) => s.id === id), `${room.width}px: ${id} waits for the owner, so it is drawn`);
    // Nothing is lost: what is not drawn is counted.
    const folds = g.spots.filter((s) => s.kind === 'fold');
    assert.equal(kinds('session') + folds.reduce((n, s) => n + s.busy + s.idle, 0), 25);
    // A phone's screen shows about 790 px under the page's bar.
    assert.ok(g.height * scaleFor(g, room) <= (room.width < 740 ? 740 : 600), `${room.width}px: ${g.height} tall`);
  }
  assert.deepEqual([draw(f, DESK).shape, draw(f, { width: 800, height: 600 }).shape, draw(f, PHONE).shape], ['sides', 'side', 'stack']);
});

test('map layout: one session shows in full; opening a fold shows its sessions and folds no other', () => {
  const small = fleetGraph([node('n')], [session('a', 'n', 'acc')], [account('acc', 'n')], none, [task(1, 'n', 'queued')], PHONE);
  wellDrawn(small);
  assert.equal(small.spots.find((s) => s.id === 's-a')!.h, 78);
  wellDrawn(fleetGraph([node('n')], [session('a', 'n', 'acc')], [account('acc', 'n')], none, [task(1, 'n', 'queued')], DESK));

  const f = busyFleet();
  const before = draw(f, PHONE);
  const fold = before.spots.find((s) => s.kind === 'fold' && s.busy + s.idle > 0)!;
  const after = draw(f, PHONE, new Set([fold.kind === 'fold' ? fold.group : '']));
  wellDrawn(after);
  assert.ok(after.height > before.height);
  assert.equal(after.spots.filter((s) => s.kind === 'fold').length, before.spots.filter((s) => s.kind === 'fold').length);
});

test('map layout: a session that starts or changes state moves no computer to the other side', () => {
  const f = busyFleet();
  const sides = (g: FleetGraph) => g.spots.filter((s) => s.kind === 'computer').map((s) => [s.id, s.x > 0]);
  assert.deepEqual(sides(draw({ ...f, sessions: f.sessions.slice(0, 2) }, DESK)), sides(draw(f, DESK)));
});
