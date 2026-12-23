// The task table of an older release: what it lacks is added, and its tasks are read as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { TaskStore } from './tasks.ts';

test('a table without the newer columns gets them, and keeps its tasks', () => {
  const db = new DatabaseSync(':memory:');
  const { task } = new TaskStore(db).add({ key: 'k', objective: 'o', output: 'f', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 1, deadlineAt: '2099-01-01T00:00:00.000Z', createdBy: 'owner' });
  db.exec('DROP INDEX tasks_stop_owed');
  for (const c of ['stop_owed', 'owner_wrote', 'started_at', 'checked_at', 'suggestion_id', 'start_lost']) db.exec(`ALTER TABLE tasks DROP COLUMN ${c}`);
  const store = new TaskStore(db);
  assert.deepEqual(store.get(task.id), task);
  assert.equal(store.update(task.id, { attempts: 0 }, { startLost: true })!.startLost, true);
  assert.deepEqual(store.owed(), []);
});

test('A-24: the stop a task owes and the session its owner wrote in stay on its record until settled, and only what can still matter is written', () => {
  const store = new TaskStore(new DatabaseSync(':memory:'));
  const add = (key: string) => store.add({ key, objective: 'o', output: 'f', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 1, deadlineAt: '2099-01-01T00:00:00.000Z', createdBy: 'owner' }).task.id;
  const end = (id: number, stopOwed: boolean) => store.update(id, { attempts: 0 }, { status: 'solved', stopOwed })!;
  const owed = () => store.owed().map((t) => [t.id, t.ownerWrote]);
  const [a, b, kept] = [add('a'), add('b'), add('kept')];
  store.ownerWrote(a, 's-a'); // before its worker's start was answered
  store.update(b, { attempts: 0 }, { sessionId: 's-b' });
  store.ownerWrote(b, 's-other'); // not its worker
  assert.ok(!('stopOwed' in end(a, true)) && !('ownerWrote' in store.get(a)!), 'the record the API answers with does not grow');
  end(b, true);
  end(kept, false);
  assert.deepEqual(owed(), [[a, 's-a'], [b, null]]);
  store.ownerWrote(b, 's-b');
  store.ownerWrote(kept, 's-kept'); // ended, and nothing owed: no use for it
  assert.deepEqual(owed(), [[a, 's-a'], [b, 's-b']]);
  const before = store.get(b)!;
  assert.deepEqual([store.stopSettled(b), store.stopSettled(b), store.stopSettled(kept)], [true, false, false]);
  assert.deepEqual(store.get(b), before, 'settling it is no change of the task');
  assert.deepEqual(owed(), [[a, 's-a']]);
});
