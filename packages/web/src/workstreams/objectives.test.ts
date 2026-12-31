// Which objectives stand on the map, in which order, and what each is tied to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TaskInfo, Workstream } from '@fleet/protocol';
import { objectivesOf, tasksOn } from './objectives.ts';

const at = '2026-05-01T10:00:00Z';
const stream = (id: number, more: Partial<Workstream> = {}): Workstream => ({ id, objective: `o${id}`, done: 'done', by: 'lysica', createdAt: at, updatedAt: at, ...more });
const task = (id: number, status: TaskInfo['status']) => ({ id, status }) as TaskInfo;
const shown = (workstreams: Workstream[], tasks: TaskInfo[] = []) => objectivesOf({ workstreams, tasks });

test('H-13: the open ones stand by age, each followed by its parts, whatever was written on last; no closed one, and no to-do', () => {
  const all = [stream(5, { parent: 2 }), stream(4), stream(2), stream(6, { parent: 5 }), stream(1, { closed: { lesson: 'l', by: 'owner', at } }), stream(3, { todo: 'owner' }), stream(7, { parent: 2 })];
  assert.deepEqual(shown(all).map((o) => o.workstream.id), [2, 5, 6, 7, 4]);
  assert.deepEqual(shown([...all].reverse()).map((o) => o.workstream.id), [2, 5, 6, 7, 4]);
});

test('H-13 AC-3: an objective says what it is part of, a to-do too; one whose parent is closed or not there, and a ring no hub writes, stand by themselves', () => {
  const parents = (...all: Workstream[]) => Object.fromEntries(shown(all).map((o) => [o.workstream.id, o.parent?.objective ?? null]));
  assert.deepEqual(parents(stream(1), stream(2, { parent: 1 })), { 1: null, 2: 'o1' });
  assert.deepEqual(parents(stream(1, { todo: 'lysica' }), stream(2, { parent: 1 })), { 2: 'o1' });
  assert.deepEqual(parents(stream(1, { closed: { lesson: 'l', by: 'owner', at } }), stream(2, { parent: 1 }), stream(3, { parent: 9 })), { 2: null, 3: null });
  assert.deepEqual(parents(stream(1, { parent: 2 }), stream(2, { parent: 1 }), stream(3, { parent: 3 })), { 1: 'o2', 2: 'o1', 3: null });
});

test('H-13 AC-1: an objective has its linked tasks that go on, and its domain as the owner calls it, none before they have any', () => {
  const w = stream(1, { tasks: [1, 2, 3, 4], domain: 'home' });
  assert.deepEqual(shown([w], [task(1, 'working'), task(2, 'solved'), task(3, 'queued'), task(4, 'residual'), task(5, 'working')])[0].tasks.map((t) => t.id), [1, 3]);
  // A to-do has no card: its tasks count for what it is part of, through another to-do too, and not for that of an objective above; a ring no hub writes ends.
  const all = [stream(1, { tasks: [1] }), stream(2, { parent: 1, todo: 'lysica', tasks: [2, 3] }), stream(3, { parent: 2, todo: 'owner', tasks: [4] }), stream(4, { parent: 1, tasks: [5] }), stream(5, { parent: 1, todo: 'owner', tasks: [6], closed: { lesson: 'l', by: 'owner', at } })];
  const tasks = [1, 2, 4, 5, 6].map((id) => task(id, 'working')).concat(task(3, 'solved'));
  assert.deepEqual(shown(all, tasks).map((o) => [o.workstream.id, o.tasks.map((t) => t.id)]), [[1, [1, 2, 4]], [4, [5]]]);
  assert.deepEqual(tasksOn(all[1], all, tasks).map((t) => t.id), [2, 4], 'a to-do opened has its own');
  const ring = [stream(1, { parent: 2, todo: 'owner', tasks: [1] }), stream(2, { parent: 1, todo: 'owner', tasks: [2] })];
  assert.deepEqual(tasksOn(ring[0], ring, tasks).map((t) => t.id), [1, 2]);
  const domain = (domains?: Array<{ id: string; name: string }>) => objectivesOf({ workstreams: [w], tasks: [], domains })[0].domain?.name;
  assert.deepEqual([domain([{ id: 'home', name: 'Home' }]), domain([]), domain()], ['Home', undefined, undefined]);
});
