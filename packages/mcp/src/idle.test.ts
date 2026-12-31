// Lysica's tools for workers that stand still (ADR-038), over a stand-in for the hub: what they ask it, and what they add of their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerCardTools, registerFleetTools, registerIdleTools } from './index.ts';
import { fakeServer, stubClient } from './stub.testkit.ts';

function tools(reply: (path: string) => unknown) {
  const { tools, shapes, server } = fakeServer(), calls: Array<[string, string, unknown]> = [];
  const client = stubClient(calls, (_m, path) => ({ status: 200, data: reply(path) }));
  for (const register of [registerIdleTools, registerFleetTools, registerCardTools]) register(server as never, client);
  return { calls, shapes, run: async (name: string, a: object) => { const r = await tools.get(name)!(a as never); return { isError: r.isError, said: JSON.parse(r.content[0].text) }; } };
}
const list = { standing: 1, notes: { hour: 1, day: 2 }, workers: [{ session: 's1', state: 'idle', since: 't', runs: null, startedBy: 'human', may: { prompt: 'suggest', act: true, end: false }, roundsLeft: 5, quiet: null }, { session: 's2', state: 'idle', since: 't', runs: null, startedBy: 'supervisor', may: { prompt: 'send', act: true, end: true }, roundsLeft: 5 },
  { session: 's3', state: 'idle', since: 't', runs: null, startedBy: 'human', may: { prompt: 'send', act: true, end: true }, ownerEnds: true, roundsLeft: 1 },
  { session: 'from an older hub', state: 'idle', since: 't', runs: null, may: { prompt: 'send', act: true }, roundsLeft: 5 }], preferences: [{ id: 3, text: 'Ask me first.', since: 't' }] };

test('fleet_idle gives the list as the hub has it; one is left by its name or its id', async () => {
  const t = tools((path) => (path === '/api/idle' ? list : { session: 's1', until: 'T' }));
  const { said } = await t.run('fleet_idle', {});
  assert.deepEqual([said.workers[0].session, said.preferences[0].text], ['s1', 'Ask me first.']);
  assert.deepEqual(said.workers.map((w: { startedBy: string | null; may: { end: boolean }; ownerEnds?: true }) => [w.startedBy, w.may.end, w.ownerEnds]), [['owner', false, undefined], ['you', true, undefined], ['owner', true, true], [null, false, undefined]], 'who started each, which is hers to end, and which the owner chose to end');
  await t.run('fleet_idle_leave', { session: 'builder', hours: 2, reason: 'still-running' });
  assert.deepEqual(t.calls, [['GET', '/api/idle', undefined], ['POST', '/api/idle/s1/leave', { hours: 2, reason: 'still-running' }]]);
});

test('her status says how many stand still and why no note comes; a card about a worker names it by its id', async () => {
  const t = tools((path) => (path === '/api/idle?brief=1' ? { standing: 3, held: 'hour', notes: { hour: 12, day: 20 } } : {}));
  assert.deepEqual((await t.run('fleet_status', {})).said.workersIdle, { standing: 3, held: 'hour', notes: { hour: 12, day: 20 } });
  t.calls.length = 0;
  const card = { what: 'End it?', why: 'w', options: [{ id: 'end', label: 'End', cost: 'n' }, { id: 'no', label: 'No', cost: 'n' }], recommend: 'end', undo: 'u' };
  await t.run('fleet_card_ask', { ...card, workstreams: [], worker: { session: 'builder', step: 'end', option: 'end' } });
  assert.deepEqual(t.calls, [['POST', '/api/cards', { ...card, worker: { session: 's1', step: 'end', option: 'end' } }]]);
  assert.match((t.shapes.get('fleet_card_ask') as Record<string, { description?: string }>).worker.description ?? '', /Where the yes lets that worker send words to somebody, spend, log in or do what cannot be undone, name act as well/);
  assert.match((t.shapes.get('fleet_card_ask') as Record<string, { description?: string }>).worker.description ?? '', /name it here, or the owner may be asked about that worker twice, by you and by Fleet\. .+asks the owner no question of its own about it while your card is open/, 'ADR-042');
});
