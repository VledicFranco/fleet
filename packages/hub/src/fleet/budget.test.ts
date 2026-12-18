// The supervisor's budget state (V-4): her workers are the live ones she spawned or that work her active tasks (not
// the owner's, not exited ones); a task filed is a start but not a worker; holds count until released (twice is once);
// the owner, and a spend no limit applies to, hold nothing.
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

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-budget-'));
  const db = new Db(dir);
  const sessions = new Map<string, SessionInfo>();
  const done = () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  const spawned = (id: string, actor: 'supervisor' | 'human') => db.addEvent({ at: new Date().toISOString(), kind: 'audit.spawn', actor, sessionId: id, data: {} });
  const task = (sessionId: string, createdBy: string, status: 'working' | 'solved' = 'working') => {
    const { task: t } = db.tasks.add({ key: `k-${sessionId}`, objective: 'o', output: 'f', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 1, deadlineAt: new Date(Date.now() + 60_000).toISOString(), createdBy });
    db.tasks.update(t.id, { attempts: 0 }, { status, sessionId });
  };
  return { db, sessions, done, spawned, task };
}

test("her workers: live ones she spawned or that work her active tasks; not the owner's, not exited, not a finished task's", () => {
  const { db, sessions, done, spawned, task } = setup();
  try {
    for (const id of ['hers', 'owners', 'gone', 'her-task', 'owner-task', 'old-task']) sessions.set(id, w(id, id === 'gone' ? { state: 'exited' } : {}));
    sessions.set('lysica', w('lysica', { role: 'supervisor' }));
    spawned('hers', 'supervisor'); spawned('owners', 'human'); spawned('gone', 'supervisor');
    task('her-task', 'supervisor'); task('owner-task', 'human'); task('old-task', 'supervisor', 'solved');
    const budget = new SupervisorBudget({ workers: 5 }, db, sessions);
    assert.deepEqual([...budget.workers()].sort(), ['her-task', 'hers']);
    assert.equal(budget.usage().workers.used, 2);
  } finally { done(); }
});

test('holds count until released, twice is once; a task filed is a start, not a worker; the owner and an unlimited spend hold nothing', () => {
  const { db, sessions, done } = setup();
  try {
    const budget = new SupervisorBudget({ workers: 1, startsPerHour: 2 }, db, sessions);
    const filed = budget.hold('supervisor', 'task')!;
    assert.deepEqual([budget.usage().workers.used, budget.usage().startsLastHour.used], [0, 1]);
    const spawn = budget.hold('supervisor', 'spawn')!;
    assert.deepEqual([budget.usage().workers.used, budget.usage().startsLastHour.used], [1, 2]);
    assert.throws(() => budget.hold('supervisor', 'worker'), (e: unknown) => e instanceof HttpError && e.status === 429 && /workers of its own/.test(e.message));
    assert.throws(() => budget.hold('supervisor', 'task'), (e: unknown) => e instanceof HttpError && e.status === 429 && /starts \(sessions and tasks\) an hour$/.test(e.message), 'in flight only: no time to name');
    spawn(); spawn();
    filed();
    assert.deepEqual([budget.usage().workers.used, budget.usage().startsLastHour.used], [0, 0], 'each gave back one place');
    assert.equal(budget.hold('human', 'spawn'), null);
    assert.equal(budget.hold('supervisor', 'studio'), null, 'no studio limit: nothing held');
  } finally { done(); }
});
