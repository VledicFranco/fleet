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
import type { SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { Db } from '../store/index.ts';
import { SupervisorBudget } from './budget.ts';

const w = (id: string, over: Partial<SessionInfo> = {}) => ({ id, nodeId: 'n1', accountId: 'a1', role: 'worker', state: 'busy', ...over }) as SessionInfo;
const is429 = (re: RegExp) => (e: unknown) => e instanceof HttpError && e.status === 429 && re.test(e.message);

function setup(limits = {}, reported = { all: true }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-budget-'));
  const db = new Db(dir);
  const sessions = new Map<string, SessionInfo>();
  let clock = Date.UTC(2026, 11, 18, 12, 0);
  const budget = new SupervisorBudget(limits, db, sessions, () => reported.all, () => clock);
  const task = (sessionId: string | null, createdBy: string, status: 'queued' | 'working' | 'verifying' | 'suspended' | 'solved' = 'working') => {
    const { task: t } = db.tasks.add({ key: `k-${sessionId}-${createdBy}-${status}`, objective: 'o', output: 'f', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 1, deadlineAt: new Date(clock + 60_000).toISOString(), createdBy });
    if (status !== 'queued' || sessionId) db.tasks.update(t.id, { attempts: 0 }, { status, sessionId });
    return db.tasks.get(t.id)!;
  };
  const done = () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { db, sessions, budget, task, done, advance: (ms: number) => { clock += ms; } };
}

test('her workers: started for her (spawn id, restart), or working her active tasks; her waiting tasks hold places; not the owner\'s', () => {
  const { db, sessions, budget, task, done } = setup({ workers: 9 });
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
    budget.inventory('n1');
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
  const reported = { all: false };
  const { budget, done } = setup({ workers: 2, studioPerDay: 5 }, reported);
  try {
    assert.throws(() => budget.start('supervisor', 'spawn'), (e: unknown) => e instanceof HttpError && e.status === 503);
    assert.ok(budget.studio('supervisor'), 'a studio call does not need them');
    reported.all = true;
    assert.ok(budget.start('supervisor', 'spawn'));
  } finally { done(); }
});

test('after a hub restart her workers on a node not heard from yet count as last recorded; its inventory settles them', () => {
  const { db, sessions, budget, done } = setup({ workers: 2 });
  try {
    db.budget.worker('spawn:a'); db.budget.worker('spawn:b'); db.budget.worker('session:wc');
    budget.seen(w('wa', { spawnId: 'a', nodeId: 'n2' }));
    budget.seen(w('wb', { spawnId: 'b', nodeId: 'n2', state: 'exited' }));
    budget.seen(w('wc', { nodeId: 'n3' }));
    budget.seen(w('owners', { spawnId: 'zz', nodeId: 'n2' }));
    // A fresh hub (as after a release): nothing in its map yet, but the records say where her workers ran.
    const fresh = new SupervisorBudget({ workers: 2 }, db, new Map(), () => true);
    assert.deepEqual([...fresh.workers().live].sort(), ['wa', 'wc']);
    assert.throws(() => fresh.start('supervisor', 'spawn'), is429(/2 workers of its own/));
    // n2 reports: wa is gone (exited while the hub was away), so only what it reports now counts.
    fresh.inventory('n2');
    assert.deepEqual([...fresh.workers().live], ['wc']);
    assert.deepEqual([...new SupervisorBudget({}, db, new Map(), () => true).workers().live], ['wc'], 'recorded: n2 runs none of hers now');
    sessions.set('wa', w('wa', { spawnId: 'a', nodeId: 'n2' }));
    budget.inventory('n2'); budget.seen(sessions.get('wa')!);
    assert.deepEqual([...fresh.workers().live].sort(), ['wc'], 'the fresh hub has not seen it in its own map');
    budget.gone('wc');
    assert.deepEqual([...new SupervisorBudget({}, db, new Map(), () => true).workers().live], ['wa'], 'removed: no longer live');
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
