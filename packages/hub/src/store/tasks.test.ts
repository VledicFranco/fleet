// The task table of an older release: what it lacks is added, and its tasks are read as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { TaskStore } from './tasks.ts';

test('a table without the newer columns gets them, and keeps its tasks', () => {
  const db = new DatabaseSync(':memory:');
  const { task } = new TaskStore(db).add({ key: 'k', objective: 'o', output: 'f', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 1, deadlineAt: '2099-01-01T00:00:00.000Z', createdBy: 'owner' });
  for (const c of ['started_at', 'checked_at', 'suggestion_id', 'start_lost']) db.exec(`ALTER TABLE tasks DROP COLUMN ${c}`);
  const store = new TaskStore(db);
  assert.deepEqual(store.get(task.id), task);
  assert.equal(store.update(task.id, { attempts: 0 }, { startLost: true })!.startLost, true);
});
