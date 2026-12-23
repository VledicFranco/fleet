// The task table of an older release: what it lacks is added, and its tasks are read as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { TaskStore } from './tasks.ts';

test('a table without the newer columns gets them, and keeps its tasks', () => {
  const db = new DatabaseSync(':memory:');
  const { task } = new TaskStore(db).add({ key: 'k', objective: 'o', output: 'f', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 1, deadlineAt: '2099-01-01T00:00:00.000Z', createdBy: 'owner' });
  db.exec('DROP INDEX tasks_stop_owed');
  for (const c of ['stop_owed', 'owner_wrote', 'brief_owed', 'started_at', 'checked_at', 'suggestion_id', 'start_lost']) db.exec(`ALTER TABLE tasks DROP COLUMN ${c}`);
  const store = new TaskStore(db);
  assert.deepEqual(store.get(task.id), task);
  assert.equal(store.update(task.id, { attempts: 0 }, { startLost: true })!.startLost, true);
  assert.deepEqual([store.owed(), store.owesBrief(task.id)], [[], false]);
});

test('that a worker was never told its task is kept by the session, for a task at work alone, until it is told or another worker has it; the record the API answers with does not grow', () => {
  const store = new TaskStore(new DatabaseSync(':memory:'));
  const { id } = store.add({ key: 'k', objective: 'o', output: 'f', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 1, deadlineAt: '2099-01-01T00:00:00.000Z', createdBy: 'owner' }).task;
  store.briefUntold(id, 's-1'); // said before its start was answered
  assert.equal(store.owesBrief(id), false, 'no worker of it is known yet');
  const task = store.update(id, { attempts: 0 }, { status: 'working', sessionId: 's-1' })!;
  assert.deepEqual([store.owesBrief(id), 'briefOwed' in task], [true, false]);
  store.update(id, { attempts: 0 }, { sessionId: 's-2' });
  assert.equal(store.owesBrief(id), false, 'its next worker was told as it started');
  store.briefUntold(id, 's-2');
  assert.equal(store.owesBrief(id), true);
  store.update(id, { attempts: 0 }, { briefOwed: null });
  assert.equal(store.owesBrief(id), false);
  store.update(id, { attempts: 0 }, { status: 'canceled' });
  store.briefUntold(id, 's-2');
  assert.equal(store.owesBrief(id), false, 'a task that ended is told to nobody');
});

test('A-24 AC-2: a task at work when its table gets the column says that nobody noted where the owner wrote, until this release starts a worker for it', () => {
  const db = new DatabaseSync(':memory:');
  const first = new TaskStore(db);
  const [a, b] = ['a', 'b'].map((key) => first.add({ key, objective: 'o', output: 'f', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 1, deadlineAt: '2099-01-01T00:00:00.000Z', createdBy: 'owner' }).task.id);
  for (const id of [a, b]) first.update(id, { attempts: 0 }, { status: 'working', sessionId: `s-${id}` });
  db.exec('DROP INDEX tasks_stop_owed');
  for (const c of ['stop_owed', 'owner_wrote']) db.exec(`ALTER TABLE tasks DROP COLUMN ${c}`);
  const store = new TaskStore(db);
  store.update(b, { attempts: 0 }, { sessionId: 's-new', ownerWrote: '' });
  for (const id of [a, b]) store.update(id, { attempts: 0 }, { status: 'canceled', stopOwed: true });
  assert.deepEqual(store.owed().map((t) => [t.id, t.sessionId, t.ownerWrote]), [[a, `s-${a}`, null], [b, 's-new', '']]);
});

test('A-24: a stop that was asked for stays so on the record, for the hub that sees the session end; its session is kept where the start was never answered', () => {
  const store = new TaskStore(new DatabaseSync(':memory:'));
  const { id } = store.add({ key: 'k', objective: 'o', output: 'f', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 1, deadlineAt: '2099-01-01T00:00:00.000Z', createdBy: 'owner' }).task;
  const owed = () => store.owed().map((t) => [t.asked, t.sessionId]);
  store.stopAsked(id, 's-1', true);
  assert.deepEqual([owed(), store.get(id)!.sessionId], [[], null], 'nothing is owed yet');
  store.update(id, { attempts: 0 }, { status: 'canceled', stopOwed: true });
  assert.deepEqual(owed(), [[false, null]]);
  store.stopAsked(id, 's-1', true);
  assert.deepEqual(owed(), [[true, 's-1']]);
  store.stopAsked(id, 's-2', false);
  assert.deepEqual(owed(), [[false, 's-1']], 'it did nothing, and its worker is the one known');
  assert.deepEqual([store.stopSettled(id), owed()], [true, []]);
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
