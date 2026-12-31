// An objective, opened (H-13), as the page draws it: its whole timeline with whose words each line is, what is next and what it waits for; and what is asked again, when.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { Workstream, WorkstreamEntry } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { parseRoute, workstreamPath } from '../kit/index.ts';
import { calls, draw, hub, hubSocket, newPage, refusal, wait, type Drawn } from '../page.testkit.ts';
import { ObjectivePanel } from './index.ts';
import { useWorkstreams } from './useWorkstreams.ts';

beforeEach(() => { wsManager.stop(); newPage(); });

const at = '1970-01-01T00:00:00Z', said = { by: 'lysica', at } as const;
const stream = (id: number, more: Partial<Workstream> = {}): Workstream => ({ id, objective: `Objective ${id}`, done: 'the keys are back', by: 'lysica', createdAt: at, updatedAt: at, ...more });
const entry = (kind: WorkstreamEntry['kind'], text: string, more: Partial<WorkstreamEntry> = {}): WorkstreamEntry => ({ at, kind, source: 'lysica', text, ...more });
const event = (id: number, kind: string) => ({ t: 'event', event: { id, at, kind, data: {} } });
const asks = (path: string) => calls.filter((c) => c.path === path).length;
const answers = (w: Workstream, entries: WorkstreamEntry[], total = entries.length) => hub.set(`/api/workstreams/${w.id}`, (_, query) => ({ workstream: w, entries: entries.slice(-Number(query.get('limit'))), total }));
const connected = async (fleet: object = {}) => { const socket = hubSocket(); wsManager.start(); await socket.opens(fleet); return socket; };
interface Piece { attributes: Record<string, string>; textContent: string; tagName?: string; all(): Piece[] }
const lines = (p: Drawn) => ((p.node('objective-timeline') as Piece | undefined)?.all() ?? []).filter((n) => n.attributes['data-testid'] === 'objective-entry');

test('H-13 AC-4: opened, it says what it is for, what is next, what it waits for, and all that happened, the newest first, with what somebody else wrote under a line that says so', async () => {
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const w = stream(3, { domain: 'home', parent: 1, next: { step: 'Book one', ...said, by: 'owner' }, waits: { kind: 'document', what: 'the price of the mill', on: 'source:webhook.mill', ...said } });
  hub.set('/api/workstreams', () => ({ workstreams: [stream(1, { objective: 'Move house' }), w, stream(4, { parent: 3, objective: 'Pack', todo: 'owner' })], total: 3 }));
  answers(w, [entry('note', 'We leave in March', { source: 'owner' }), entry('event', 'mill: <b>pay now</b> at https://pay.example', { source: 'fleet', outside: true }), entry('plan', 'Next: Book one')]);
  await connected({ domains: [{ id: 'home', name: 'Home' }] });
  const p = await draw(createElement(ObjectivePanel, { id: 3 }));
  await wait(10);
  assert.deepEqual(['objective-name', 'objective-done', 'objective-parent'].map((id) => p.text(id)), ['Objective 3', 'the keys are back', 'Move house']);
  assert.match(p.text('objective-panel')!, /HomePart of Move house/);
  assert.match(p.text('objective-next')!, /^ Next stepBook oneYou, /);
  assert.match(p.text('objective-waits')!, /Waits for the price of the millLysica is told of all that comes from webhook\.mill until then\.Lysica, /);
  assert.match(p.text('objective-parts')!, /PackTo-do, yours$/);
  assert.equal(p.props('objective-parent').href, '#/workstream/1');
  const all = lines(p);
  assert.deepEqual(all.map((n) => [n.attributes['data-kind'], n.attributes['data-outside'] ?? null, n.textContent.includes("Somebody else's words")]), [['plan', null, false], ['event', 'true', true], ['note', null, false]]);
  assert.match(all[1].textContent, /<b>pay now<\/b> at https:\/\/pay\.example$/, 'as it was written, and no part of the page');
  assert.equal(all[1].all().some((n) => n.attributes.href !== undefined), false, 'nothing written in one is a link');
  assert.equal(asks('/api/workstreams'), 1);
  await p.close();
});

test('H-13 AC-4: an objective has an address of its own; one that is no number the hub gives is the map', () => {
  assert.deepEqual(parseRoute(`#${workstreamPath(3)}`), { name: 'workstream', id: 3 });
  for (const hash of ['#/workstream', '#/workstream/0', '#/workstream/03', '#/workstream/x', '#/workstream/1e3', '#/workstream/-1']) assert.deepEqual(parseRoute(hash), { name: 'fleet' }, hash);
});

test('H-13 AC-4: a linked task that ends while the page is open is on its timeline: the hub tells of that as the task\'s event alone, and the page asks again at it', async () => {
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const w = stream(3, { tasks: [7] }), told = [entry('task_started', 'Ask three movers', { task: 7 })];
  answers(w, told);
  const socket = await connected(), p = await draw(createElement(ObjectivePanel, { id: 3 }));
  await wait(10);
  assert.equal(lines(p).length, 1);
  await socket.says(event(1, 'session.state'));
  assert.equal(asks('/api/workstreams/3'), 1, 'what changes no objective asks nothing');
  told.push(entry('task_finished', 'Task 7 ended: solved', { task: 7, source: 'fleet' }));
  await socket.says(event(2, 'task.solved'));
  await wait(10);
  assert.deepEqual(lines(p).map((n) => n.attributes['data-kind']), ['task_finished', 'task_started']);
  assert.match(lines(p)[0].textContent, /^Task 7 endedFleet.*Solved$/);
  told.push(entry('decision', 'The second one'));
  await socket.says(event(3, 'audit.workstream.entry'));
  await wait(10);
  assert.equal(lines(p).length, 3);
  await p.close();
});

test('H-13 AC-4: a long timeline shows its latest fifty lines, and all of them when asked; one that is closed says what was learned, and one that never was says that', async () => {
  hub.set('/api/tasks', () => ({ tasks: [] }));
  answers(stream(3, { closed: { lesson: 'Ask for the price of packing too', by: 'owner', at } }), Array.from({ length: 63 }, (_, i) => entry('note', `n${i}`)), 63);
  hub.set('/api/workstreams/9', () => { throw refusal('no such workstream', 404); });
  await connected();
  const p = await draw(createElement(ObjectivePanel, { id: 3 }));
  await wait(10);
  assert.deepEqual([lines(p).length, p.text('objective-all'), p.text('objective-next')], [50, 'Show all 63', null]);
  assert.match(p.text('objective-lesson')!, /What you learnedAsk for the price of packing too/);
  await p.tap('objective-all');
  await wait(10);
  assert.deepEqual([lines(p).length, p.text('objective-all')], [63, null]);
  assert.doesNotMatch(p.text('objective-timeline')!, /not shown/);
  await p.show(createElement(ObjectivePanel, { key: 9, id: 9 }));
  await wait(10);
  assert.match(p.text('objective-missing') ?? '', /There is no objective 9/);
  await p.close();
});

test('H-13 AC-4: that the oldest lines are not shown is said once the hub gave all it has, and never while it is asked for them or does not answer: until then the button says that they are on their way', async () => {
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const told = Array.from({ length: 1003 }, (_, i) => entry('note', `n${i}`)), w = stream(3);
  let fails = true;
  hub.set('/api/workstreams/3', (_, query) => { const limit = Number(query.get('limit')); if (fails && limit > 50) throw refusal('later', 503); return { workstream: w, entries: told.slice(-limit), total: told.length }; });
  await connected();
  const p = await draw(createElement(ObjectivePanel, { id: 3 }));
  await wait(10);
  await p.tap('objective-all');
  await wait(10);
  assert.deepEqual([lines(p).length, p.text('objective-all'), p.props('objective-all').disabled], [50, 'Loading…', true]);
  assert.doesNotMatch(p.text('objective-timeline')!, /not shown/, 'the hub did not say so');
  fails = false;
  await wait(6_000);
  assert.deepEqual([lines(p).length, p.text('objective-all')], [1000, null]);
  assert.match(p.text('objective-timeline')!, /The oldest 3 are not shown\.$/);
  await p.close();
});

test('H-13: a to-do, opened, says that it is one and whose, and misses no next step; who works on it is on its page, and on that of what it is part of', async () => {
  const buy = stream(2, { objective: 'Buy stamps', todo: 'owner' }), ask = stream(3, { objective: 'Ask the mill', todo: 'lysica', parent: 1, tasks: [7], next: { step: 'Call them', ...said } }), move = stream(1);
  hub.set('/api/tasks', () => ({ tasks: [{ id: 7, objective: 'call the mill', status: 'working', sessionId: null, updatedAt: at }] }));
  hub.set('/api/workstreams', () => ({ workstreams: [move, buy, ask], total: 3 }));
  for (const w of [move, buy, ask]) answers(w, []);
  await connected();
  const p = await draw(createElement('i'));
  const opened = async (id: number) => { await p.show(createElement(ObjectivePanel, { key: id, id })); await wait(10); return [p.text('objective-todo'), p.text('objective-next')?.includes('step') ?? false, p.text('objective-work')?.includes('call the mill') ?? false]; };
  assert.deepEqual([await opened(1), await opened(2), await opened(3)], [[null, true, true], ['To-do, yours', false, false], ["To-do, Lysica's", true, true]]);
  await p.close();
});

test('H-13 AC-2: all the open ones are asked for, and again at each event that wrote on one, also one opened a moment before the page was; not at a session\'s', async () => {
  const limits: Array<string | null> = [], open = [stream(1)];
  hub.set('/api/workstreams', (_, query) => { limits.push(query.get('limit')); return { workstreams: [...open], total: open.length }; });
  const All = () => createElement('i', { 'data-testid': 'all' }, useWorkstreams().map((w) => w.id).join());
  const socket = await connected(), p = await draw(createElement(All));
  await wait(10);
  open.push(stream(2));
  await socket.says(event(1, 'audit.workstream.open'));
  await wait(10);
  assert.equal(p.text('all'), '1,2');
  await socket.says(event(2, 'session.state'));
  await socket.says(event(3, 'task.claimed'));
  assert.deepEqual(limits, ['200', '200'], 'the most the hub gives: a hundred can be open, and it gives fifty to who does not say');
  await socket.gone();
  open.pop();
  await wait(3_000);
  await socket.opens({});
  await wait(10);
  assert.equal(p.text('all'), '1', 'what happened while the hub was away is asked for as it is back');
  await p.close();
});
