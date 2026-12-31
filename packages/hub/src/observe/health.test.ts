// How the owner's computers hold up (O-19): what counts as a drop and what does not, for how long a computer was away, and what
// typed keys took on their two ways. The rules by themselves, then counted on the hub's own file with a clock the test moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COUNTED_OTHER, type ComputerDay, type KeysTook } from '@fleet/protocol';
import { addDays } from '../days.ts';
import { MOST_NAMES } from './counts.ts';
import { linkSaid, NO_KEYS, oneKey, took, type LinkSaid } from './health.ts';
import { DAY, desk, NOON, TODAY } from './observe.testkit.ts';

const MIN = 60_000, HOUR = 60 * MIN;
const computer = (nodeId: string, drops: number, awaySec = 0, toComputer: KeysTook | null = null): ComputerDay => ({ nodeId, drops, awaySec, toComputer });

test('O-19 AC-1 AC-3: what the end of a link and a computer that is back count, and what is noted of it', () => {
  const at = 1000, now = 5000;
  const rows: Array<[kind: string, data: Record<string, unknown>, gone: Parameters<typeof linkSaid>[1], LinkSaid | null]> = [
    ['node.disconnected', { name: 'a' }, null, { gone: { at: now }, drops: 1 }],
    ['node.disconnected', { update: 'true' }, null, { gone: { at: now }, drops: 1 }],
    ['node.disconnected', { update: true }, null, { gone: { at: now, release: true }, drops: 0 }],
    ['node.connected', {}, null, { gone: null, drops: 0 }],
    ['node.connected', {}, { at }, { gone: null, drops: 0, away: { at, ms: 4000 } }],
    ['node.connected', {}, { at, release: true }, { gone: null, drops: 0 }],
    ['node.connected', { again: true }, null, { gone: null, drops: 1 }],
    ['node.connected', {}, { at: now + 1 }, { gone: null, drops: 0, away: { at: now + 1, ms: 0 } }], // the clock was set back meanwhile
    ['node.update.restarting', {}, { at }, null],
    ['session.exited', {}, null, null],
  ];
  for (const [kind, data, gone, said] of rows) assert.deepEqual(linkSaid({ kind, data }, gone, now), said, `${kind} ${JSON.stringify(data)} ${JSON.stringify(gone)}`);
});

test('O-19 AC-1: each time a computer drops out counts once, on the owner\'s day, and the time it was away on the day it went, once it is back', async (t) => {
  const { clock, started } = desk(t), h = started();
  h.links('n1');
  h.links('n2');
  clock.now += HOUR;
  h.leaves('n1');
  clock.now += 40_000;
  const days = async (n = 7) => (await h.observe.health(n)).days.map((d) => [d.day, ...d.computers]);
  assert.deepEqual(await days(), [[TODAY, computer('n1', 1)]], 'while it is away nobody knows for how long; one that stays linked is in no day');
  h.links('n1');
  h.leaves('n2');
  clock.now = Date.parse('2026-12-24T23:59:50Z');
  h.leaves('n1');
  clock.now += 40_000;
  h.links('n1');
  h.links('n2');
  h.leaves('n1');
  assert.deepEqual(await days(), [['2026-12-25', computer('n1', 1)], [TODAY, computer('n1', 2, 80), computer('n2', 1, 10 * HOUR / 1000 + 59 * 60 + 50)]], 'the most drops first, over midnight on the day it went');
  // The computer knew first that its line was cut, and dialled again over the link that was still open here.
  h.links('n2', { again: true });
  assert.deepEqual((await days())[0], ['2026-12-25', computer('n1', 1), computer('n2', 1)]);
  h.heard('node.disconnected', {}, null, null);
  assert.equal((await days())[0].length, 3, 'of no computer');
});

test('O-19 AC-1: a computer that is away as the hub ends, killed or not, was away until it is back at the next one, and is no second drop', async (t) => {
  const { clock, started } = desk(t), first = started();
  first.links('n1');
  first.leaves('n1');
  first.observe.write();
  clock.now += 2 * HOUR;
  const next = started();
  assert.deepEqual((await next.observe.health(1)).now, [{ nodeId: 'n1', online: false, since: '2026-12-24T12:00:00.000Z', answersMs: null }]);
  clock.now += HOUR;
  next.links('n1');
  next.observe.write();
  assert.deepEqual((await started().observe.health(1)).days[0].computers, [computer('n1', 1, 3 * HOUR / 1000)]);
});

test('O-19 AC-1: how each computer is now: linked and since when, or away and since when, and how long it takes to answer', async (t) => {
  const { clock, started } = desk(t), h = started();
  for (const id of ['quick', 'silent', 'away', 'unknown']) h.links(id);
  h.answers.set('quick', 11.2);
  h.observe.stop();
  h.leaves('unknown'); // the hub ended that link itself, and that computer never came back
  const next = started();
  next.answers.set('quick', 11.2).set('away', 3);
  clock.now += HOUR;
  for (const id of ['quick', 'silent', 'away']) next.links(id);
  clock.now += HOUR;
  next.leaves('away');
  const at = (hours: number) => new Date(NOON + hours * HOUR).toISOString();
  assert.deepEqual((await next.observe.health(1)).now, [
    { nodeId: 'quick', online: true, since: at(1), answersMs: 12 }, { nodeId: 'silent', online: true, since: at(1), answersMs: null },
    { nodeId: 'away', online: false, since: at(2), answersMs: null }, { nodeId: 'unknown', online: false, since: null, answersMs: null },
  ]);
});

test('O-19 AC-1: each day asked for is answered, as far back as ninety days, none before anything was counted, and none that only a hub from before this wrote', async (t) => {
  const { clock, started } = desk(t), h = started(), days = h.db.state('observe.days', (v) => v);
  assert.deepEqual(await h.observe.health(90), { today: TODAY, since: null, now: [], days: [] });
  const older = { calls: [], failures: [{ kind: 'rotation.failed', times: 1 }], tools: [] };
  days.set(addDays(TODAY, -5), older);
  h.observe.write();
  assert.deepEqual([(await h.observe.health(90)).since, h.observe.read(90).since], [null, addDays(TODAY, -5)], 'what failed that day was counted, and drops were not');
  clock.now = NOON - 4 * DAY;
  h.leaves('n1');
  h.observe.write();
  clock.now = NOON;
  days.set(addDays(TODAY, -2), older); // the older hub, after a rollback
  days.set(TODAY, older);
  const said = async (n: number, until?: string) => (await h.observe.health(n, until)).days.map((d) => [d.day, d.computers.length]);
  assert.deepEqual(await said(90), [[addDays(TODAY, -1), 0], [addDays(TODAY, -3), 0], [addDays(TODAY, -4), 1]]);
  assert.equal((await h.observe.health(1)).since, addDays(TODAY, -4));
  h.leaves('n2');
  assert.deepEqual(await said(1), [[TODAY, 1]], 'from the first thing counted that day on, it is');
  assert.deepEqual(await said(1, addDays(TODAY, -4)), [[addDays(TODAY, -4), 1]]);
  clock.now = NOON + 86 * DAY;
  assert.equal((await said(90)).length, 89, 'ninety, but for the one that only the older hub wrote');
  clock.now = NOON + 87 * DAY;
  assert.equal((await h.observe.health(1)).since, TODAY, 'ninety days on, it is forgotten');
});

test('O-19 AC-3: a link that ends as a release restarts the computer, or as the hub stops, is no drop, and nothing is counted of the time after it', async (t) => {
  const { clock, started, gone } = desk(t), h = started();
  h.links('n1');
  h.links('n2');
  h.leaves('n1', { update: true });
  assert.deepEqual(gone(), { n1: { at: NOON, release: true } });
  clock.now += MIN;
  h.links('n1');
  h.leaves('n1', { update: true }); // its keeper takes the release back: it restarts a second time
  h.links('n1');
  h.observe.stop();
  h.leaves('n1');
  h.leaves('n2');
  h.observe.close();
  assert.deepEqual(gone(), {});
  const next = started();
  clock.now += HOUR;
  next.links('n1');
  next.links('n2');
  next.leaves('n1');
  assert.deepEqual((await next.observe.health(7)).days.map((d) => d.computers), [[computer('n1', 1)]], 'the control: one that ends for neither reason');
});

test('O-19: a computer that came back while a hub from before this served was not away until now: its note goes as this hub starts', async (t) => {
  const { clock, open, started, gone } = desk(t), h = started();
  for (const id of ['back', 'away']) h.links(id);
  clock.now += MIN;
  for (const id of ['back', 'away']) h.leaves(id);
  h.observe.close();
  clock.now += MIN;
  open().links('back'); // on a hub that does not listen: the note stays
  assert.deepEqual(Object.keys(gone()), ['away', 'back']);
  clock.now += DAY;
  const next = started();
  assert.deepEqual(Object.keys(gone()), ['away']);
  for (const id of ['back', 'away']) next.links(id);
  assert.deepEqual((await next.observe.health(1, TODAY)).days[0].computers.map((c) => [c.nodeId, c.awaySec]), [['back', 0], ['away', (DAY + MIN) / 1000]]);
});

test('O-19 AC-2: of typed keys are told the ms within which half and nineteen of twenty went, the share over 100 ms, and whether they were few', () => {
  const keys = (...of: Array<[n: number, ms: number]>) => of.reduce((all, [n, ms]) => all.map((c, i) => c + n * oneKey(ms)[i]), [...NO_KEYS]);
  const rows: Array<[number[], KeysTook | null]> = [
    [keys(), null],
    [keys([1, 0.4]), { halfMs: 10, mostMs: 10, slowPct: 0, few: true }],
    [keys([19, 20], [1, 3000]), { halfMs: 25, mostMs: 25, slowPct: 5, few: false }],
    [keys([18, 20], [2, 3000]), { halfMs: 25, mostMs: 5000, slowPct: 10, few: false }],
    [keys([10, 10], [10, 10.1]), { halfMs: 10, mostMs: 25, slowPct: 0, few: false }],
    [keys([1, 100], [1, 100.1]), { halfMs: 100, mostMs: 200, slowPct: 50, few: true }],
    [keys([19, 400]), { halfMs: 400, mostMs: 400, slowPct: 100, few: true }],
    [keys([3, 30_000], [1, 61_000]), { halfMs: 30_000, mostMs: 30_000, slowPct: 100, few: true }],
  ];
  for (const [counts, said] of rows) assert.deepEqual(took(counts), said, JSON.stringify(counts));
});

test('O-19 AC-2: a typed key counts under its session, its computer and the day, each way by itself; a computer adds up its sessions, and the owner\'s own line all of them', async (t) => {
  const { clock, started } = desk(t), h = started(), quick = Array(20).fill(20) as number[];
  h.types('builder', 'n1', 'toComputer', ...quick);
  h.types('builder', 'n1', 'toPage', ...quick);
  h.types('writer', 'n1', 'toComputer', 700, 700);
  h.types('mover', 'n2', 'toPage', 90);
  const day = (await h.observe.health(7)).days[0];
  const fast: KeysTook = { halfMs: 25, mostMs: 25, slowPct: 0, few: false }, slow: KeysTook = { halfMs: 800, mostMs: 800, slowPct: 100, few: true };
  assert.deepEqual(day.sessions, [
    { sessionId: 'writer', nodeId: 'n1', toComputer: slow, toPage: null },
    { sessionId: 'mover', nodeId: 'n2', toComputer: null, toPage: { halfMs: 100, mostMs: 100, slowPct: 0, few: true } },
    { sessionId: 'builder', nodeId: 'n1', toComputer: fast, toPage: fast },
  ], 'the slowest first');
  assert.deepEqual(day.computers, [computer('n1', 0, 0, { halfMs: 25, mostMs: 800, slowPct: 9, few: false }), computer('n2', 0)]);
  assert.deepEqual(day.toPage, { halfMs: 25, mostMs: 25, slowPct: 0, few: false });
  clock.now += DAY;
  h.types('builder', 'n1', 'toComputer', 20);
  assert.deepEqual((await h.observe.health(1)).days[0], { day: '2026-12-25', toPage: null, computers: [computer('n1', 0, 0, { ...fast, few: true })], sessions: [{ sessionId: 'builder', nodeId: 'n1', toComputer: { ...fast, few: true }, toPage: null }] });
  assert.equal(JSON.stringify(await h.observe.health(7)).includes('22'), false, 'how many they were is told nowhere');
});

test('O-19 AC-1 AC-2: during a release both hubs count, and what they counted adds up', async (t) => {
  const { started, kept } = desk(t), old = started(), next = started();
  old.leaves('n1');
  old.types('builder', 'n1', 'toComputer', ...Array(12).fill(20) as number[]);
  next.leaves('n1');
  next.types('builder', 'n1', 'toComputer', ...Array(12).fill(700) as number[]);
  old.observe.close();
  next.observe.write();
  assert.equal(kept().length, 1);
  const [day] = (await next.observe.health(1)).days;
  assert.deepEqual([day.computers.map((c) => c.drops), day.sessions.map((s) => s.toComputer)], [[2], [{ halfMs: 25, mostMs: 800, slowPct: 50, few: false }]]);
});

test('O-19 AC-2: a day holds two hundred sessions by name: the keys of one more count as other, and none is lost to its computer or to the owner\'s own line', async (t) => {
  const { started } = desk(t), h = started();
  for (let i = 0; i < MOST_NAMES; i++) h.types(`s${i}`, 'n1', 'toComputer', 20);
  h.observe.write();
  for (const id of ['late', 'later']) for (const way of ['toComputer', 'toPage'] as const) h.types(id, 'n1', way, ...Array(MOST_NAMES).fill(3000) as number[]);
  h.types('elsewhere', 'n2', 'toComputer', 20);
  h.types('s0', 'n1', 'toComputer', 20);
  const [day] = (await h.observe.health(1)).days, all: KeysTook = { halfMs: 5000, mostMs: 5000, slowPct: 100, few: false };
  assert.equal(day.sessions.length, MOST_NAMES + 2);
  assert.deepEqual(day.sessions.filter((s) => s.sessionId === COUNTED_OTHER), [{ sessionId: COUNTED_OTHER, nodeId: 'n1', toComputer: all, toPage: all }, { sessionId: COUNTED_OTHER, nodeId: 'n2', toComputer: took(oneKey(20)), toPage: null }]);
  assert.deepEqual(day.computers.map((c) => [c.nodeId, c.toComputer?.slowPct]), [['n1', 67], ['n2', 0]]);
  assert.deepEqual(day.toPage, all);
});

test('O-19: a link, or a key, that cannot be counted is one line in the log and never an error for whoever told of it', async (t) => {
  const { clock, started } = desk(t), h = started(), log = t.mock.method(console, 'error', () => {});
  t.after(() => { clock.zone = 'UTC'; });
  const state = h.db.state.bind(h.db), broken = t.mock.method(h.db, 'state', (...of: Parameters<typeof state>) => { if (of[0] === 'observe.gone') throw new Error('disk I/O error'); return state(...of); });
  h.leaves('n1');
  h.leaves('n1');
  assert.equal(log.mock.callCount(), 1);
  broken.mock.restore();
  clock.zone = 'nowhere';
  h.types('builder', 'n1', 'toComputer', 20);
  clock.zone = 'UTC';
  h.leaves('n1');
  assert.deepEqual((await h.observe.health(1)).days[0].computers, [computer('n1', 1)]);
});
