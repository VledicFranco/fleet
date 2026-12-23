// The supervisor's budget state (V-4): her workers are the live ones started for her (by spawn id or, restarted, by
// session id) or working her active tasks, plus a place for each task of hers still waiting; a start is recorded at once
// and taken back when refused (twice is once); a task's worker does not count against itself; a studio call costs once
// it was sent (refunded if Gemini billed nothing); windows end; the counts never read the events table; the owner holds nothing; and while a node has
// not reported, her workers cannot be counted (503).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WORKTREE_SPAWN_MS, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { Db } from '../store/index.ts';
import { SupervisorBudget, UNSURE_START_MS } from './budget.ts';

const w = (id: string, over: Partial<SessionInfo> = {}) => ({ id, nodeId: 'n1', accountId: 'a1', role: 'worker', state: 'busy', ...over }) as SessionInfo;
const is429 = (re: RegExp) => (e: unknown) => e instanceof HttpError && e.status === 429 && re.test(e.message);

type Reported = { all: boolean; nodes: Set<string>; unread?: Array<{ id: string; nodeId: string; spawnId?: string }> };
const linksOf = (r: Reported) => ({ allReported: () => r.all, reported: (n: string) => r.nodes.has(n), unread: () => r.unread ?? [] });
/** A hub that starts and serves (the public port is its own), seeing no node reported yet. */
const serving = (db: Db, now: () => number, limits = {}) => { const b = new SupervisorBudget(limits, db, new Map(), linksOf({ all: true, nodes: new Set() }), now); b.serving(); return b; };

function setup(limits = {}, reported: Reported = { all: true, nodes: new Set(['n1']) }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-budget-'));
  const db = new Db(dir);
  const sessions = new Map<string, SessionInfo>();
  let clock = Date.UTC(2026, 11, 18, 12, 0);
  const now = () => clock;
  const budget = new SupervisorBudget(limits, db, sessions, linksOf(reported), now);
  const task = (sessionId: string | null, createdBy: string, status: 'queued' | 'working' | 'verifying' | 'suspended' | 'solved' = 'working') => {
    const { task: t } = db.tasks.add({ key: `k-${sessionId}-${createdBy}-${status}`, objective: 'o', output: 'f', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 1, deadlineAt: new Date(clock + 60_000).toISOString(), createdBy });
    if (status !== 'queued' || sessionId) db.tasks.update(t.id, { attempts: 0 }, { status, sessionId });
    return db.tasks.get(t.id)!;
  };
  const done = () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { db, sessions, budget, task, done, now, advance: (ms: number) => { clock += ms; } };
}

test('a worker of hers that its computer lists and the hub cannot read holds its place, by its session or its spawn, linked or not, and so its task holds none beside it; the owner\'s holds none, nor one that ended', () => {
  const reported: Reported = { all: true, nodes: new Set(['n1']) };
  const { db, budget, task, done } = setup({ workers: 3 }, reported);
  try {
    for (const key of ['session:hers', 'session:her-task', 'spawn:unanswered']) db.budget.worker(key);
    task('her-task', 'supervisor');
    budget.inventory('n1');
    assert.deepEqual([budget.workers().live.size, budget.workers().waiting], [0, 1], 'neither is there');
    reported.unread = [{ id: 'hers' }, { id: 'her-task' }, { id: 'late', spawnId: 'unanswered' }, { id: 'owners' }].map((s) => ({ ...s, nodeId: 'n1' }));
    for (const s of reported.unread) budget.seen(s);
    const held = () => [[...budget.workers().live].sort(), budget.workers().unsure, budget.workers().waiting];
    assert.deepEqual(held(), [['her-task', 'hers', 'late'], 0, 0]);
    assert.throws(() => budget.start('supervisor', 'spawn'), is429(/3/));
    reported.nodes.clear();
    budget.offline('n1');
    assert.deepEqual(held(), [['her-task', 'hers', 'late'], 0, 0], 'away: as last recorded, like any other');
    assert.throws(() => budget.start('supervisor', 'spawn'), is429(/3/));
    budget.seen({ id: 'late', nodeId: 'n1', spawnId: 'unanswered', state: 'exited' });
    assert.deepEqual(held(), [['her-task', 'hers'], 0, 0], 'it ended');
  } finally { done(); }
});

test('a computer that is away frees her workers\' places two days after it left, whatever another computer reports meanwhile', () => {
  const DAY = 86_400_000;
  const reported: Reported = { all: true, nodes: new Set(['n1']) };
  const { db, sessions, budget, done, advance } = setup({ workers: 1 }, reported);
  try {
    db.budget.worker('session:hers');
    sessions.set('hers', w('hers'));
    budget.seen(w('hers'));
    reported.nodes.delete('n1');
    budget.offline('n1');
    advance(1.5 * DAY);
    reported.nodes.add('n2');
    budget.inventory('n2');
    assert.equal(budget.usage().workers.used, 1, 'away for less than two days');
    advance(DAY);
    assert.equal(budget.usage().workers.used, 0, 'the other computer\'s report did not start the two days over');
  } finally { done(); }
});

test('her workers: started for her (spawn id, restart), or working her active tasks; her waiting tasks hold places; not the owner\'s', () => {
  const reported: Reported = { all: true, nodes: new Set() };
  const { db, sessions, budget, task, done } = setup({ workers: 9 }, reported);
  try {
    db.budget.worker('spawn:sp-1'); db.budget.worker('session:restarted');
    sessions.set('hers', w('hers', { spawnId: 'sp-1' }));
    sessions.set('restarted', w('restarted'));
    sessions.set('gone', w('gone', { spawnId: 'sp-1', state: 'exited' }));
    sessions.set('owners', w('owners', { spawnId: 'sp-owner' }));
    sessions.set('her-task', w('her-task'));
    sessions.set('owner-task', w('owner-task'));
    sessions.set('lysica', w('lysica', { role: 'supervisor' }));
    task('her-task', 'supervisor'); task('owner-task', 'human'); task(null, 'supervisor', 'queued'); task(null, 'human', 'queued');
    assert.deepEqual([...budget.workers().live], ['her-task'], 'before n1 reports, its sessions in the map are not counted by key');
    reported.nodes.add('n1');
    const mine = budget.workers();
    assert.deepEqual([...mine.live].sort(), ['her-task', 'hers', 'restarted']);
    assert.equal(mine.waiting, 1, 'her queued task holds a place; the owner\'s does not');
    assert.equal(budget.usage().workers.used, 4);
  } finally { done(); }
});

test('a start is recorded at once and taken back when refused (twice is once); in flight it holds a worker place; the owner holds nothing', () => {
  const { budget, done, db } = setup({ workers: 1, startsPerHour: 2 });
  try {
    const first = budget.start('supervisor', 'spawn')!;
    assert.deepEqual([budget.usage().workers.used, budget.usage().startsLastHour.used], [1, 1]);
    assert.ok(db.budget.workers([`spawn:${first.spawnId}`]).size, 'its worker is recorded before the node is asked');
    assert.throws(() => budget.start('supervisor', 'spawn'), is429(/workers of its own/));
    first.refused(); first.refused();
    assert.deepEqual([budget.usage().workers.used, budget.usage().startsLastHour.used], [0, 0]);
    assert.equal(db.budget.workers([`spawn:${first.spawnId}`]).size, 0);
    const second = budget.start('supervisor', 'spawn')!;
    second.done(); second.done();
    assert.deepEqual([budget.usage().workers.used, budget.usage().startsLastHour.used], [0, 1], 'answered: no longer in flight, still a start');
    assert.equal(budget.start('human', 'spawn'), null);
    const free = budget.studio('supervisor')!;
    free.sent(); free.done();
    assert.equal(budget.usage().studioLastDay.used, 1, 'no studio limit: never refused, still recorded for a limit set later');
  } finally { done(); }
});

test("a task's own worker does not count against itself, another's does; the owner's task holds nothing", () => {
  const { sessions, budget, task, done, db } = setup({ workers: 1 });
  try {
    const waiting = task(null, 'supervisor', 'queued');
    assert.equal(budget.usage().workers.used, 1);
    const held = budget.taskWorker(waiting)!;
    assert.equal(typeof held, 'string');
    assert.ok(db.budget.workers([`spawn:${held}`]).size, 'its worker is recorded before the node is asked');
    assert.equal(budget.taskWorker(task(null, 'human', 'queued')), null);
    sessions.set('other', w('other'));
    task('other', 'supervisor');
    assert.throws(() => budget.taskWorker(waiting), is429(/1 workers of its own/));
    budget.notStarted(held);
    assert.equal(db.budget.workers([`spawn:${held}`]).size, 0, 'the node refused it: no record stays, however often a waiting task asks');
  } finally { done(); }
});

test('a studio call costs once Gemini answered, holds its place meanwhile; windows end; the events table is never read', () => {
  const { budget, done, db, advance } = setup({ studioPerDay: 1, startsPerHour: 1 });
  try {
    const failed = budget.studio('supervisor')!;
    assert.throws(() => budget.studio('supervisor'), is429(/1 studio calls a day$/), 'in flight: no time to name');
    failed.done();
    const paid = budget.studio('supervisor')!;
    paid.sent(); paid.sent(); paid.done();
    paid.refund(); paid.refund();
    assert.equal(budget.usage().studioLastDay.used, 0, 'refunded once: Gemini billed nothing');
    const billed = budget.studio('supervisor')!;
    billed.sent(); billed.done();
    assert.equal(budget.usage().studioLastDay.used, 1);
    assert.throws(() => budget.studio('supervisor'), is429(/the next place frees at 2026-12-19T12:00:00\.000Z/));
    budget.start('supervisor', 'task')!.done();
    assert.throws(() => budget.start('supervisor', 'task'), is429(/an hour \(the next place frees at 2026-12-18T13:00:00\.000Z\)/));
    // The hub's events are pruned past the newest 100,000; the budget keeps its own records.
    (db as unknown as { db: { exec(s: string): void } }).db.exec('DELETE FROM events');
    assert.deepEqual([budget.usage().startsLastHour.used, budget.usage().studioLastDay.used], [1, 1]);
    advance(60 * 60_000 + 1);
    assert.equal(budget.usage().startsLastHour.used, 0);
    advance(22 * 60 * 60_000);
    budget.start('supervisor', 'task')!.done(); // a spend: records past the keep go
    assert.equal(budget.usage().studioLastDay.used, 1, '23 hours on, a studio call still counts');
    advance(60 * 60_000);
    assert.equal(budget.usage().studioLastDay.used, 0);
  } finally { done(); }
});

test('while an online node has not reported, her workers cannot be counted: a start that needs them waits (503)', () => {
  const reported: Reported = { all: false, nodes: new Set() };
  const { budget, done } = setup({ workers: 2, studioPerDay: 5 }, reported);
  try {
    assert.throws(() => budget.start('supervisor', 'spawn'), (e: unknown) => e instanceof HttpError && e.status === 503);
    assert.ok(budget.studio('supervisor'), 'a studio call does not need them');
    reported.all = true;
    assert.ok(budget.start('supervisor', 'spawn'));
  } finally { done(); }
});

test('her workers where the hub cannot see them count as last recorded: after a restart, while a link is down, two days at most', () => {
  const { db, budget, task, done, now, advance } = setup({ workers: 2 });
  try {
    db.budget.worker('spawn:a'); db.budget.worker('spawn:b'); db.budget.worker('session:wc');
    budget.seen(w('wa', { spawnId: 'a', nodeId: 'n2' }));
    budget.seen(w('wb', { spawnId: 'b', nodeId: 'n2', state: 'exited' }));
    budget.seen(w('wc', { nodeId: 'n3' }));
    budget.seen(w('owners', { spawnId: 'zz', nodeId: 'n2' }));
    // A fresh hub (as after a release): no node has reported yet, but the records say where her workers ran.
    const r: Reported = { all: true, nodes: new Set() };
    const fresh = new SupervisorBudget({ workers: 2 }, db, new Map(), linksOf(r), now);
    assert.deepEqual([...fresh.workers().live].sort(), ['wa', 'wc']);
    assert.throws(() => fresh.start('supervisor', 'spawn'), is429(/2 workers of its own/));
    // n2 reports none of hers (wa exited while the hub was away): only what it reports now counts.
    fresh.inventory('n2'); r.nodes.add('n2');
    assert.deepEqual([...fresh.workers().live], ['wc']);
    assert.deepEqual([...new SupervisorBudget({}, db, new Map(), linksOf({ all: true, nodes: new Set() }), now).workers().live], ['wc'], 'recorded: n2 runs none of hers now');
    budget.gone('wc');
    assert.deepEqual([...fresh.workers().live], [], 'removed: no longer live');
    // A task of hers working on a node not reported yet is one worker, not one plus a waiting task.
    db.budget.worker('spawn:t');
    budget.seen(w('wt', { spawnId: 't', nodeId: 'n3' }));
    task('wt', 'supervisor');
    assert.deepEqual([fresh.usage().workers.used, fresh.workers().waiting], [1, 0]);
    budget.gone('wt');
    // A link that drops: what ran there counts from then, for two days; a node gone longer is let go.
    db.budget.worker('spawn:d');
    budget.seen(w('wd', { spawnId: 'd', nodeId: 'n4' }));
    advance(3 * 24 * 60 * 60_000);
    assert.deepEqual([...fresh.workers().live], [], 'three days on, n4 never back');
    new SupervisorBudget({}, db, new Map(), linksOf({ all: true, nodes: new Set() }), now); // a canary that never serves
    assert.deepEqual([...fresh.workers().live], [], 'stamps nothing');
    const restarted = serving(db, now);
    assert.deepEqual([...restarted.workers().live], ['wd'], 'a hub that just started counts the records from its start');
    budget.offline('n4');
    advance(2 * 24 * 60 * 60_000 - 1);
    assert.deepEqual([...fresh.workers().live], ['wd']);
    advance(2);
    assert.deepEqual([...fresh.workers().live], [], 'n4 has been away two days');
    // Hubs that start again while it stays away do not keep its places: two days from when it left, not from their start.
    budget.seen(w('wd', { spawnId: 'd', nodeId: 'n4' }));
    budget.offline('n4');
    for (let i = 0; i < 3; i++) {
      advance(20 * 60 * 60_000);
      const again = serving(db, now);
      assert.deepEqual([...again.workers().live], i < 2 ? ['wd'] : [], `a hub started ${(i + 1) * 20} hours after n4 left`);
    }
    // n4 back (reported again), then a hub that crashed: it counts from the next hub's start, not from when n4 left before.
    budget.seen(w('wd', { spawnId: 'd', nodeId: 'n4' }));
    advance(24 * 60 * 60_000);
    assert.deepEqual([...serving(db, now).workers().live], ['wd']);
  } finally { done(); }
});

test('a start the node did not answer holds a place by its record: until its node reports, or 2 minutes while it is linked', () => {
  const { db, budget, task, done, now, advance } = setup({ workers: 5, startsPerHour: 10 });
  try {
    const linked = budget.start('supervisor', 'spawn')!;
    linked.unsure('n1'); linked.unsure('n1');
    assert.deepEqual([budget.usage().workers.used, budget.usage().startsLastHour.used], [1, 1], 'held once, by its record, and still a start');
    advance(119_000);
    assert.equal(budget.usage().workers.used, 1);
    advance(2_000);
    assert.equal(budget.usage().workers.used, 0, 'its node reported nothing in 2 minutes: it did not start it');
    const away = budget.start('supervisor', 'spawn')!;
    away.unsure('n9');
    advance(60 * 60_000);
    const fresh = new SupervisorBudget({}, db, new Map(), linksOf({ all: true, nodes: new Set(['n1']) }), now);
    assert.equal(fresh.usage().workers.used, 1, 'across a restart of the hub, until n9 reports');
    budget.seen(w('late', { spawnId: away.spawnId, nodeId: 'n9' }));
    assert.deepEqual([[...fresh.workers().live], fresh.workers().unsure], [['late'], 0], 'reported: hers, counted once');
    budget.seen(w('late', { spawnId: away.spawnId, nodeId: 'n9', state: 'exited' }));
    assert.deepEqual([[...fresh.workers().live], fresh.workers().unsure], [[], 0], 'exited: no longer held');
    budget.start('supervisor', 'spawn')!.unsure('n9');
    budget.inventory('n9');
    assert.deepEqual([[...fresh.workers().live], fresh.workers().unsure], [[], 0], 'its inventory settles both');
    // Unanswered past its 2 minutes while n1 stayed linked: never started; n1's link closing later does not revive it.
    const lapsed = budget.start('supervisor', 'spawn')!;
    lapsed.unsure('n1');
    advance(3 * 60_000);
    budget.offline('n1');
    const unsureAway = () => new SupervisorBudget({}, db, new Map(), linksOf({ all: true, nodes: new Set() }), now).workers().unsure;
    assert.equal(unsureAway(), 0);
    budget.inventory('n1');
    // Unanswered a minute ago when the link closes: the node may have started it, so it stays held.
    budget.start('supervisor', 'spawn')!.unsure('n1');
    advance(60_000);
    budget.offline('n1');
    assert.equal(unsureAway(), 1);
    budget.inventory('n1');
    // Unanswered because the link was lost (its node not reported then): held, even if a later link closes before
    // reporting, minutes on.
    budget.start('supervisor', 'spawn')!.unsure('n8');
    advance(3 * 60_000);
    budget.offline('n8');
    assert.equal(unsureAway(), 1);
    budget.inventory('n8');
    // Her task's worker likewise.
    const sp = budget.taskWorker(task(null, 'supervisor', 'queued'))!;
    budget.unsure(sp, 'n8');
    advance(3 * 60_000);
    budget.offline('n8');
    assert.equal(unsureAway(), 1);
    budget.inventory('n8');
    budget.start('supervisor', 'restart', 'again')!.unsure('n1');
    assert.deepEqual([...budget.workers().live], ['again'], 'a restart the node did not answer is that session');
    assert.equal(db.budget.workers(['session:again']).size, 1);
  } finally { done(); }
});

test('a refused restart forgets its worker only if this start recorded it; finished and canceled tasks hold no place', () => {
  const { db, budget, task, done } = setup({ workers: 5 });
  try {
    db.budget.worker('session:old');
    budget.start('supervisor', 'restart', 'old')!.refused();
    assert.equal(db.budget.workers(['session:old']).size, 1, 'hers before: still hers');
    budget.start('supervisor', 'restart', 'new')!.refused();
    assert.equal(db.budget.workers(['session:new']).size, 0);
    task(null, 'supervisor', 'solved'); task(null, 'supervisor', 'suspended'); task(null, 'supervisor', 'verifying');
    assert.equal(budget.workers().waiting, 0, 'a finished task waits for nothing, nor one suspended or being checked');
    task(null, 'supervisor', 'queued');
    assert.equal(budget.workers().waiting, 1);
  } finally { done(); }
});

test('spends older than two days go, and so do workers last seen not running; live ones stay', () => {
  const { db, done } = setup();
  try {
    const t0 = new Date(Date.UTC(2026, 0, 1));
    db.budget.spend('start', t0);
    db.budget.worker('spawn:dead', t0); db.budget.seen(['spawn:dead'], 'n1', 'd', false, t0);
    db.budget.worker('spawn:alive', t0); db.budget.seen(['spawn:alive'], 'n1', 'l', true, t0);
    const later = new Date(t0.getTime() + 2 * 24 * 60 * 60_000 + 1);
    db.budget.spend('studio', later);
    assert.equal(db.budget.since('start', '2000-01-01').count, 0);
    assert.equal(db.budget.since('studio', '2000-01-01').count, 1);
    assert.deepEqual([...db.budget.workers(['spawn:dead', 'spawn:alive'])], ['spawn:alive']);
  } finally { done(); }
});

test('a workers table of an earlier shape is made again, so the hub starts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-budget-'));
  try {
    const old = new DatabaseSync(path.join(dir, 'fleet.db'));
    old.exec("CREATE TABLE supervisor_workers (key TEXT PRIMARY KEY, at TEXT NOT NULL); INSERT INTO supervisor_workers VALUES ('spawn:x', 't')");
    old.close();
    const db = new Db(dir);
    db.budget.worker('spawn:y');
    db.budget.unsure('spawn:y', 'n1', null);
    assert.equal(db.budget.running().length, 1);
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a start its node says it is still making a worktree for keeps its place through the inventory, for as long as that may take', () => {
  const { sessions, budget, done, advance } = setup({ workers: 1 });
  try {
    const lost = budget.start('supervisor', 'spawn')!;
    budget.inventory('n1', [lost.spawnId]);
    assert.equal(budget.usage().workers.used, 1, 'the hub still waits for the answer: one place, not two');
    lost.unsure('n1');
    budget.inventory('n1', [lost.spawnId, 'someone-elses']);
    assert.throws(() => budget.start('supervisor', 'spawn'), is429(/worker/));
    advance(UNSURE_START_MS + 1000);
    assert.throws(() => budget.start('supervisor', 'spawn'), is429(/worker/), 'git may still work');
    sessions.set('late', w('late', { spawnId: lost.spawnId }));
    budget.seen(sessions.get('late')!);
    assert.deepEqual([[...budget.workers().live], budget.workers().unsure], [['late'], 0], 'it turned up: counted once');
    sessions.clear();
    budget.gone('late');
    const never = budget.start('supervisor', 'spawn')!;
    never.unsure('n1');
    budget.inventory('n1', [never.spawnId]);
    advance(WORKTREE_SPAWN_MS + 1000);
    assert.equal(budget.workers().unsure, 0, 'one that never turned up lets go');
  } finally { done(); }
});
