// The tasks as the hub says them, for the map, the list and a session's page: which of two answers counts, and what is asked again after one that failed (ADR-041, 14).
// What the map draws of them: mission/ended.test.ts; the row of the one the list was opened at: list/ListView.test.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { answered, calls, draw, hub, hubSocket, newPage, put, refusal, wait } from '../page.testkit.ts';
import { useFleet } from './route.ts';
import { useTask, useTasksToSee } from './useTasks.ts';

beforeEach(() => { wsManager.stop(); newPage(); });

const task = (id: number) => ({ id, objective: `Task ${id}`, status: 'solved' }) as unknown as TaskInfo;
const connected = async () => { const socket = hubSocket(); wsManager.start(); await socket.opens({}); return socket; };
/** The hub's answers at `path`, each held until the test gives it, the oldest first. */
const held = (path: string) => {
  const out: Array<{ says: (r: unknown) => void; fails: () => void }> = [];
  hub.set(path, () => new Promise((says, no) => { out.push({ says, fails: () => no(new TypeError('Failed to fetch')) }); }));
  return out;
};
const asks = (path: string) => calls.filter((c) => c.path === path).length;
const taskEvent = (id: number) => ({ t: 'event', event: { id, at: '1970-01-01T00:00:00Z', kind: 'task.claimed', sessionId: 's', data: {} } });
/** How many requests for the tasks are out: handed to the browser, and neither answered nor given up. `ends` puts the browser's own `fetch` back. */
function counting() {
  const browsers = globalThis.fetch, count = { out: 0, ends: () => put('fetch', browsers) };
  put('fetch', (url: string, init?: RequestInit) => {
    const sent = browsers(url, init);
    if (!url.startsWith('/api/tasks')) return sent;
    let over = false;
    const end = () => { if (!over) { over = true; count.out--; } };
    count.out++;
    init?.signal?.addEventListener('abort', end);
    sent.then(end, end);
    return sent;
  });
  return count;
}

test('H-22 AC-4: a request for the tasks does not stay out: it is given up once a newer answer is taken, after 10 s without an answer, and as the page goes; 40 tasks that change in 20 s with a hub that never answers leave none out', async () => {
  const All = () => createElement('i', { 'data-testid': 'known' }, String(useTasksToSee().known));
  const socket = await connected(), count = counting();
  try {
    const out = held('/api/tasks'), p = await draw(createElement(All));
    await socket.says(taskEvent(1));
    await socket.says(taskEvent(2));
    assert.deepEqual([out.length, count.out], [3, 3]);
    out[2].says({ tasks: [] });
    await answered();
    assert.deepEqual([p.text('known'), count.out], ['true', 0], 'the newest answered: the two before it can add nothing, and are given up');
    // The hub answers no more, and a task changes every half second.
    hub.set('/api/tasks', () => new Promise(() => undefined));
    let most = 0;
    for (let i = 3; i <= 42; i++) {
      await socket.says(taskEvent(i));
      most = Math.max(most, count.out);
      await wait(500);
      if (i % 10 === 0) await socket.says({ t: 'pong' }); // the hub is there all the while
    }
    assert.deepEqual([asks('/api/tasks'), most, p.text('known')], [43, 20, 'false'], 'each of the 40 was sent, and given up 10 s later');
    await wait(9600);
    assert.equal(count.out, 0, '10 s after the last of them none is out');
    // The newest one failed by that, so it is asked again 5 s later: that one request is given up as the page goes.
    await socket.says({ t: 'pong' });
    await wait(5000);
    assert.deepEqual([asks('/api/tasks'), count.out], [44, 1]);
    await p.close();
    assert.equal(count.out, 0);
  } finally { count.ends(); }
});

test('H-22 AC-6: a request for the tasks that is given up as the hub goes, or as the page goes, has not failed: it is out no more, and nothing is asked again for it', async () => {
  const All = () => createElement('i', { 'data-testid': 'known' }, String(useTasksToSee().known));
  const socket = await connected(), count = counting();
  try {
    hub.set('/api/tasks', () => new Promise(() => undefined));
    const p = await draw(createElement(All));
    assert.deepEqual([asks('/api/tasks'), count.out], [1, 1]);
    await socket.gone();
    assert.equal(count.out, 0, 'given up as the hub went');
    await wait(30_000);
    assert.deepEqual([asks('/api/tasks'), count.out], [1, 0], 'what was given up did not fail: nothing asks for it again, 5 s later or ever, out there');
    // Back, the tasks are asked for, and that request is out as the page goes.
    await socket.opens({});
    assert.deepEqual([asks('/api/tasks'), count.out], [2, 1]);
    await p.close();
    assert.equal(count.out, 0, 'given up as the page went');
    await wait(6000);
    assert.deepEqual([asks('/api/tasks'), count.out], [2, 0]);
  } finally { count.ends(); }
});

test('H-22 AC-6: in no drawing of the page are the tasks known while the hub is away, nor in the first one after what is asked for changed: what was known before is not known of that', async () => {
  const drawn: string[] = [];
  const All = ({ again }: { again: number }) => { const { known } = useTasksToSee(again), { connected } = useFleet(); drawn.push(`${connected ? 'there' : 'away'} ${again} ${known}`); return null; };
  const socket = await connected();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const p = await draw(createElement(All, { again: 0 }));
  await answered();
  assert.equal(drawn.at(-1), 'there 0 true');
  await socket.gone();
  await wait(2000);
  await socket.opens({});
  await answered();
  assert.deepEqual([drawn.filter((d) => d.startsWith('away')).length > 0, drawn.includes('away 0 true'), drawn.at(-1)], [true, false, 'there 0 true']);
  await p.show(createElement(All, { again: 1 }));
  await answered();
  assert.deepEqual([drawn.find((d) => d.startsWith('there 1')), drawn.at(-1)], ['there 1 false', 'there 1 true']);
  // What was asked before it changed answers late, and before what is asked now does: that is no answer to this.
  const out = held('/api/tasks');
  await socket.says(taskEvent(1));
  await p.show(createElement(All, { again: 2 }));
  out[0].says({ tasks: [] });
  await answered();
  assert.deepEqual([out.length, drawn.at(-1)], [2, 'there 2 false']);
  out[1].says({ tasks: [] });
  await answered();
  assert.equal(drawn.at(-1), 'there 2 true');
  await p.close();
});

test('A-25 AC-5: of two requests for the tasks that are out at once the newer one\'s answer stays: the older one\'s, late, changes nothing, and where that fails nothing more is asked', async () => {
  const All = ({ again }: { again: number }) => { const { tasks, asked } = useTasksToSee(again); return createElement('i', { 'data-testid': 'all' }, `${asked}: ${tasks.map((t) => t.id).join(' ')}`); };
  await connected();
  const out = held('/api/tasks'), p = await draw(createElement(All, { again: 0 }));
  await p.show(createElement(All, { again: 1 }));
  assert.equal(out.length, 2);
  out[1].says({ tasks: [task(5)] });
  await answered();
  out[0].says({ tasks: [task(4), task(5)] });
  await answered();
  assert.equal(p.text('all'), '1: 5');
  // Again two at once, and the older one fails.
  await p.show(createElement(All, { again: 2 }));
  await p.show(createElement(All, { again: 3 }));
  assert.equal(out.length, 4);
  out[3].says({ tasks: [task(6)] });
  await answered();
  out[2].fails();
  await answered();
  await wait(20_000);
  assert.deepEqual([p.text('all'), out.length], ['3: 6', 4]);
  await p.close();
});

test('A-25 AC-5: a page that opens without a connection asks for the tasks once, and again as the hub is there: not every 5 s in between', async () => {
  const All = () => createElement('i', { 'data-testid': 'all' }, useTasksToSee().tasks.map((t) => t.id).join(' ')), socket = hubSocket();
  wsManager.start();
  hub.set('/api/tasks', () => { throw new TypeError('Failed to fetch'); });
  const p = await draw(createElement(All));
  await answered();
  await wait(20_000);
  assert.equal(asks('/api/tasks'), 1);
  hub.set('/api/tasks', () => ({ tasks: [task(4)] }));
  await socket.opens({});
  await answered();
  assert.deepEqual([p.text('all'), asks('/api/tasks')], ['4', 2]);
  await p.close();
});

test('A-25 AC-5: the one task the list was opened at is asked for again every 5 s until the hub has answered, while the page is connected; without a connection as that is back, and one there is not is not asked for again', async () => {
  const One = ({ id }: { id?: number }) => createElement('i', { 'data-testid': 'one' }, useTask(id)?.objective ?? 'none');
  const socket = await connected(), PATH = '/api/tasks/6';
  hub.set(PATH, () => { throw new TypeError('Failed to fetch'); });
  const p = await draw(createElement(One, { id: 6 }));
  await answered();
  await wait(4900);
  assert.deepEqual([p.text('one'), asks(PATH)], ['none', 1]);
  hub.set(PATH, () => { throw refusal('the hub is starting', 503); });
  await wait(100);
  await answered();
  assert.deepEqual([p.text('one'), asks(PATH)], ['none', 2]);
  await socket.gone();
  await answered();
  await wait(20_000);
  assert.equal(asks(PATH), 2, 'nobody is asked out there');
  await socket.opens({});
  await answered();
  assert.equal(asks(PATH), 3);
  hub.set(PATH, () => task(6));
  await wait(5000);
  await answered();
  await wait(20_000);
  assert.deepEqual([p.text('one'), asks(PATH)], ['Task 6', 4], 'it answered');
  // Another one: what the first is told late is not shown in its place, nor is that asked for again.
  const out = held(PATH);
  await socket.says({ t: 'event', event: { id: 61, at: '1970-01-01T00:00:00Z', kind: 'task.claimed', sessionId: 's', data: {} } });
  hub.set('/api/tasks/7', () => { throw refusal('no such task', 404); });
  await p.show(createElement(One, { id: 7 }));
  out[0].fails();
  await answered();
  await wait(20_000);
  assert.deepEqual([p.text('one'), asks(PATH), asks('/api/tasks/7')], ['none', 5, 1], 'that there is none is an answer');
  await p.close();
});
