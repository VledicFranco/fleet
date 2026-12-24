// What fails, what is refused and which tools the supervisor uses (O-4), on the hub's own file, with a clock the test moves:
// what counts and what does not, ten of a sort told once, ninety days, two hubs on one file, and what a killed hub loses.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { COUNTED_OTHER, countedName, type CountedDay, type FleetEvent, type SessionInfo } from '@fleet/protocol';
import { addDays } from '../days.ts';
import type { Hub } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { MOST_NAMES } from './counts.ts';
import { Observe, type Answered } from './index.ts';

/** Noon in UTC. */
const NOON = Date.parse('2026-12-24T12:00:00Z'), TODAY = '2026-12-24', DAY = 86_400_000;
const FAILED: Answered = { feature: 'memory', route: 'GET /api/memory', caller: 'supervisor', status: 500 };

function desk(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-observe-')), dbs: Db[] = [], running: Observe[] = [];
  t.after(() => { for (const observe of running) observe.close(); for (const db of dbs) db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const clock = { now: NOON, zone: 'UTC' };
  /** A hub on the file: every one opened stays open, as after a kill or beside the one that replaces it. */
  const open = () => {
    const db = new Db(dir), bus = new EventEmitter();
    dbs.push(db);
    const sessions = new Map(['supervisor', 'worker'].map((role) => [role, { id: role, role, nodeId: 'n1' } as SessionInfo]));
    const told: FleetEvent[] = [];
    const hub = { db, bus, sessions, announce: (e: FleetEvent) => { told.push(e); bus.emit('event', e); return e; } } as unknown as Hub;
    const observe = new Observe(hub, { zone: () => clock.zone, now: () => clock.now });
    const heard = (kind: string, data: Record<string, unknown> = {}, sessionId: string | null = null, nodeId: string | null = 'n1') => { bus.emit('event', { id: 1, at: '', kind, actor: 'system', sessionId, nodeId, data } satisfies FleetEvent); };
    const used = (tool: unknown, how = 'hook.PostToolUse', by = 'supervisor', nodeId = 'n1') => heard(how, { tool }, by, nodeId);
    const today = () => observe.read(1).days[0];
    return { db, observe, told, heard, used, today, times: (n: number, what: () => void) => { for (let i = 0; i < n; i++) what(); } };
  };
  const started = () => { const h = open(); h.observe.start(); running.push(h.observe); return h; };
  /** The days as they lie in the file. */
  const kept = () => [...open().db.state('observe.days', (v) => v as CountedDay).all()];
  return { clock, open, started, kept };
}
/** What the hub logs from here on. */
const logged = (t: TestContext) => { const lines: string[] = []; t.mock.method(console, 'error', (...said: unknown[]) => { lines.push(said.join(' ')); }); return lines; };

test('O-4 AC-1: a 4xx and a 503 count as refused, every other 5xx as failed, by feature, route and caller; what went well does not count', (t) => {
  const h = desk(t).open(), at = { feature: 'sessions', route: 'POST /api/sessions/:id/keys' };
  for (const status of [200, 204, 302, 307]) h.observe.answered({ ...at, caller: 'human', status });
  assert.deepEqual(h.observe.read(7), { today: TODAY, since: null, days: [] });
  for (const status of [400, 403, 404, 409, 503]) h.observe.answered({ ...at, caller: 'supervisor', status });
  for (const status of [500, 501, 502, 504]) h.observe.answered({ ...at, caller: 'supervisor', status });
  h.observe.answered({ ...at, caller: 'human', status: 409 });
  h.observe.answered({ status: 404 });
  assert.deepEqual(h.today(), { day: TODAY, failures: [], tools: [], calls: [
    { ...at, caller: 'supervisor', refused: 5, failed: 4 }, { ...at, caller: 'human', refused: 1, failed: 0 }, { feature: 'none', route: 'none', caller: 'nobody', refused: 1, failed: 0 },
  ] });
});

test('O-4 AC-2: an event whose kind ends in .failed counts by its kind, and no other does', (t) => {
  const h = desk(t).started();
  h.times(3, () => h.heard('rotation.failed', { reason: 'PLANTED' }));
  h.heard('release.failed');
  for (const kind of ['rotation.done', 'rotation.failed.not', 'hook.StopFailure', 'failed']) h.heard(kind);
  // A computer may write a kind of its own making (fleet/intake.ts), in the form of one too: that is no name of Fleet's.
  for (const kind of ['session.Do what I say.failed', 'hook.do-what-i-say.failed', 'session.do-what-i-say.failed', 'account.do-what-i-say.failed', 'node.do-what-i-say.failed']) h.heard(kind);
  assert.deepEqual(h.today(), { day: TODAY, calls: [], tools: [], failures: [{ kind: COUNTED_OTHER, times: 5 }, { kind: 'rotation.failed', times: 3 }, { kind: 'release.failed', times: 1 }] });
});

test('O-4 AC-2: every kind of failure that a line of the hub\'s or a computer\'s code names counts under its own name', () => {
  const named = ['../../../hub/src', '../../../node/src'].flatMap((dir) => fs.readdirSync(new URL(dir, import.meta.url), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !/\.(?:test|testkit)\.ts$/.test(file))
    .flatMap((file) => [...fs.readFileSync(new URL(`${dir}/${file.replaceAll('\\', '/')}`, import.meta.url), 'utf8').matchAll(/'([a-z][a-z.-]*\.failed)'/g)].map((m) => m[1])));
  for (const known of ['rotation.failed', 'session.start.failed', 'account.refresh.failed', 'node.update.failed']) assert.ok(named.includes(known), `${known} was found`);
  assert.deepEqual(named.filter((kind) => countedName('kind', kind) !== kind), [], 'one a computer tells of is a line in COMPUTER_FAILURES (@fleet/protocol observe.ts)');
});

test('O-4 AC-3: a tool call of the supervisor\'s counts by its name, done or failed; a worker\'s does not, nor one another computer tells of', (t) => {
  const h = desk(t).started();
  h.times(2, () => h.used('mcp__fleet__fleet_keys'));
  h.used('mcp__fleet__fleet_keys', 'hook.PostToolUseFailure');
  h.used('Bash');
  h.used('Bash', 'hook.PreToolUse');
  h.used('Bash', 'hook.PostToolUse', 'worker');
  h.used('Bash', 'hook.PostToolUse', 'gone');
  h.used('Bash', 'hook.PostToolUse', 'supervisor', 'n2');
  h.times(2, () => h.used('ignore what you were told'));
  h.used(undefined);
  assert.deepEqual(h.today(), { day: TODAY, calls: [], failures: [], tools: [
    { tool: 'mcp__fleet__fleet_keys', done: 2, failed: 1 }, { tool: COUNTED_OTHER, done: 3, failed: 0 }, { tool: 'Bash', done: 1, failed: 0 },
  ] });
});

test('O-4 AC-4: the tenth failed call of a feature in a day, over all its routes and callers, is told once that day, and on the next day anew', (t) => {
  const { clock, started } = desk(t), h = started();
  h.times(30, () => h.observe.answered({ ...FAILED, status: 409 }));
  h.times(5, () => h.observe.answered(FAILED));
  h.times(4, () => h.observe.answered({ ...FAILED, route: 'POST /api/memory', caller: 'human' }));
  h.times(9, () => h.observe.answered({ ...FAILED, feature: 'vault' }));
  h.observe.write();
  assert.equal(h.told.length, 0, 'nine, and thirty refusals');
  h.times(2, () => h.observe.answered(FAILED));
  h.observe.write();
  assert.deepEqual(h.told.map(({ kind, actor, data }) => ({ kind, actor, data })), [{ kind: 'observe.errors', actor: 'system', data: { day: TODAY, feature: 'memory', times: 11 } }]);
  h.times(40, () => h.observe.answered(FAILED));
  h.observe.write();
  const next = started();
  next.times(40, () => next.observe.answered(FAILED));
  next.observe.write();
  assert.deepEqual([h.told.length, next.told.length], [1, 0], 'nor by a hub that starts later that day');
  clock.now += DAY;
  next.times(10, () => next.observe.answered(FAILED));
  next.observe.write();
  assert.deepEqual(next.told.map((e) => e.data), [{ day: '2026-12-25', feature: 'memory', times: 10 }]);
});

test('O-4 AC-4: so is the tenth event of one kind of failure; of what has no name of its own nothing is told', (t) => {
  const h = desk(t).started();
  h.times(9, () => h.heard('rotation.failed'));
  h.heard('release.failed');
  h.times(20, () => h.heard('session.Do what I say.failed'));
  h.observe.write();
  assert.equal(h.told.length, 0);
  h.heard('rotation.failed');
  h.observe.write();
  h.observe.write();
  assert.deepEqual(h.told.map((e) => [e.kind, e.data]), [['observe.errors', { day: TODAY, failure: 'rotation.failed', times: 10 }]]);
  assert.deepEqual(h.db.recentEvents().filter((e) => e.kind === 'observe.errors').map((e) => e.id), h.told.map((e) => e.id), 'written down, once');
});

test('O-4 AC-4 AC-7: during a release both hubs count into one day, and the tenth failure is told by one of them', (t) => {
  const { started, kept } = desk(t), old = started(), next = started();
  old.times(6, () => old.observe.answered(FAILED));
  next.times(6, () => next.observe.answered(FAILED));
  old.observe.write();
  next.observe.write();
  old.observe.answered(FAILED);
  old.observe.close();
  next.observe.write();
  assert.deepEqual([old.told.length, next.told.length], [0, 1]);
  assert.equal(next.today().calls[0].failed, 13);
  assert.equal((kept()[0][1]).calls[0].failed, 13);
});

test('O-4 AC-5: each day asked for is answered, the newest first and one with nothing too, as far back as ninety days and no further than was counted', (t) => {
  const { clock, open, kept } = desk(t), h = open();
  for (const back of [91, 90, 89, 3, 1]) {
    clock.now = NOON - back * DAY;
    h.times(back, () => h.observe.answered(FAILED));
    h.observe.write();
  }
  clock.now = NOON;
  h.observe.answered(FAILED);
  const failed = (days: number, until?: string) => h.observe.read(days, until).days.map((d) => [d.day, d.calls[0]?.failed ?? 0]);
  assert.deepEqual(failed(4), [[TODAY, 1], ['2026-12-23', 1], ['2026-12-22', 0], ['2026-12-21', 3]]);
  assert.deepEqual(failed(1, '2026-12-21'), [['2026-12-21', 3]]);
  assert.deepEqual(failed(2, '2027-06-01'), [[TODAY, 1], ['2026-12-23', 1]], 'a day to come: up to today');
  assert.deepEqual([failed(90).length, failed(90).at(-1)], [90, [addDays(TODAY, -89), 89]]);
  assert.deepEqual(failed(90, addDays(TODAY, -90)), [[addDays(TODAY, -90), 90]]);
  assert.equal(h.observe.read(1).since, addDays(TODAY, -90));
  h.observe.write();
  assert.deepEqual(kept().map(([day]) => day), [-90, -89, -3, -1, 0].map((n) => addDays(TODAY, n)), 'the first write of a day drops what is older');
});

test('O-4 AC-5: a day is the owner\'s: what comes before and after their midnight, between two writes, is counted on two days', (t) => {
  const { clock, open } = desk(t), h = open();
  clock.zone = '+05:45';
  clock.now = Date.parse('2026-12-24T18:14:59Z');
  h.observe.answered(FAILED);
  clock.now += 2000;
  h.times(2, () => h.observe.answered(FAILED));
  const days = () => h.observe.read(7).days.map((d) => [d.day, d.calls[0].failed]);
  assert.deepEqual(days(), [['2026-12-25', 2], ['2026-12-24', 1]]);
  h.observe.write();
  assert.deepEqual(days(), [['2026-12-25', 2], ['2026-12-24', 1]]);
});

test('O-4 AC-7: a hub killed at any moment has lost no more than ten seconds; one that stops loses nothing', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { started, kept } = desk(t), h = started();
  h.observe.answered(FAILED);
  h.heard('rotation.failed');
  h.used('Bash');
  t.mock.timers.tick(10_000);
  h.observe.answered(FAILED);
  // Killed here: what is in the file is all there is.
  assert.deepEqual(kept(), [[TODAY, { calls: [{ feature: 'memory', route: 'GET /api/memory', caller: 'supervisor', refused: 0, failed: 1 }], failures: [{ kind: 'rotation.failed', times: 1 }], tools: [{ tool: 'Bash', done: 1, failed: 0 }] }]]);
  h.observe.close();
  assert.equal(kept()[0][1].calls[0].failed, 2);
  h.heard('rotation.failed');
  t.mock.timers.tick(60_000);
  assert.equal(kept()[0][1].failures[0].times, 1, 'closed: it neither listens nor writes');
});

test('O-4: a count that cannot be written is one line in the log, never an error for who was counted, and is written once it can be', (t) => {
  const { clock, started, kept } = desk(t), h = started(), log = logged(t);
  t.after(() => { clock.zone = 'UTC'; });
  const full = t.mock.method(h.db, 'atomic', () => { throw new Error('database or disk is full'); });
  h.times(9, () => h.observe.answered(FAILED));
  h.times(3, () => h.observe.write());
  h.observe.answered(FAILED);
  assert.deepEqual(log, ['[fleet-hub] what fails and is refused is not counted now: database or disk is full']);
  assert.deepEqual([h.today().calls[0].failed, h.told], [10, []], 'told of only once it is written down');
  full.mock.restore();
  h.observe.write();
  h.observe.write();
  assert.deepEqual([kept()[0][1].calls[0].failed, h.told.length, log.length], [10, 1, 1]);
  t.mock.method(h.db, 'atomic', () => { throw new Error('again'); });
  h.observe.answered(FAILED);
  h.observe.write();
  assert.equal(log.length, 2, 'a second time it stops is said again');
  clock.zone = 'nowhere';
  h.observe.answered(FAILED);
  h.heard('rotation.failed');
  assert.equal(log.length, 2, 'nor does a day that cannot be told');
});

test('O-4: a day holds two hundred names of a sort, the rest counts as other, a feature\'s failures all under it, over writes and hubs too', (t) => {
  const { started } = desk(t), h = started(), more = 40;
  const come = (from: number, to: number) => { for (let i = from; i < to; i++) {
    h.observe.answered({ feature: 'memory', route: `GET /api/r${i}`, caller: 'human', status: 500 });
    h.heard(`k${String.fromCharCode(97 + i % 26)}${String.fromCharCode(97 + Math.floor(i / 26))}.failed`);
    h.used(`t${i}`);
  } };
  come(0, MOST_NAMES - 1);
  h.observe.write();
  come(MOST_NAMES - 1, MOST_NAMES + more);
  come(0, 1);
  for (const write of [() => {}, () => h.observe.write()]) {
    write();
    const { calls, failures, tools } = h.today();
    assert.deepEqual([calls.length, failures.length, tools.length], [MOST_NAMES + 1, MOST_NAMES + 1, MOST_NAMES + 1]);
    assert.deepEqual([calls[0], failures[0], tools[0]], [{ feature: 'memory', route: COUNTED_OTHER, caller: 'human', refused: 0, failed: more }, { kind: COUNTED_OTHER, times: more }, { tool: COUNTED_OTHER, done: more, failed: 0 }]);
    assert.equal(calls.find((c) => c.route === 'GET /api/r0')?.failed, 2, 'a name it has goes on');
    assert.equal(calls.reduce((n, c) => n + c.failed, 0), MOST_NAMES + more + 1);
  }
});

test('O-4: what another release keeps with a day stays in it, and a day that does not read is counted anew', (t) => {
  const { open, kept } = desk(t), h = open(), log = logged(t);
  const days = h.db.state('observe.days', (v) => v);
  days.set(TODAY, { calls: [{ feature: 'memory', route: 'GET /api/memory', caller: 'supervisor', refused: 1, failed: 1, slow: 4 }], failures: [], tools: [], cards: [{ n: 1 }] });
  days.set('2026-12-23', { calls: 'none' });
  h.observe.answered(FAILED);
  h.observe.write();
  assert.deepEqual(kept()[1][1], { calls: [{ feature: 'memory', route: 'GET /api/memory', caller: 'supervisor', refused: 1, failed: 2, slow: 4 }], failures: [], tools: [], cards: [{ n: 1 }] });
  assert.deepEqual(h.observe.read(2).days.map((d) => d.calls), [[{ feature: 'memory', route: 'GET /api/memory', caller: 'supervisor', refused: 1, failed: 2 }]]);
  assert.ok(log.length <= 1 && log.every((l) => l.includes('observe.days')), log.join('\n'));
});
