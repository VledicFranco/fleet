// The tasks as the hub says them, for the map, the list and a session's page: what is asked again after a request that failed (ADR-041, 14).
// What the map draws of them: mission/ended.test.ts; the row of the one the list was opened at: list/ListView.test.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { answered, calls, draw, hub, hubSocket, newPage, refusal, wait } from '../page.testkit.ts';
import { useTask } from './useTasks.ts';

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
