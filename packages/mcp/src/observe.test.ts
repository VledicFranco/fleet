// fleet_counts (O-4): what she reads of what failed, was refused and which tools she used, for the days she asks for. fleet_health
// (O-19): how the owner's computers hold up on those days, under the names the fleet has for them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { STATES_ONLY_TOOLS, type Counted, type FleetHealth, type FleetState, type KeysTook } from '@fleet/protocol';
import { registerFleetTools, registerObserveTools } from './index.ts';
import { fakeServer, session, state, stubClient, type Calls, type Reply } from './stub.testkit.ts';

const counted: Counted = { today: '2026-12-24', since: '2026-12-20', days: [
  { day: '2026-12-24', calls: [{ feature: 'page state', route: 'POST /api/sessions/:id/keys', caller: 'supervisor', refused: 2, failed: 0 }, { feature: 'none', route: 'none', caller: 'nobody', refused: 1, failed: 0 }], failures: [{ kind: 'rotation.failed', times: 3 }], tools: [{ tool: 'mcp__fleet__fleet_keys', done: 4, failed: 2 }] },
  { day: '2026-12-23', calls: [], failures: [], tools: [] },
] };

function asked(reply: Reply = () => ({ status: 200, data: counted }), tool = 'fleet_counts', fleet?: FleetState) {
  const calls: Calls = [];
  const { tools, shapes, described, server } = fakeServer();
  for (const register of [registerObserveTools, registerFleetTools]) register(server as never, stubClient(calls, reply, fleet));
  const call = async (args: Record<string, unknown> = {}) => { const out = await tools.get(tool)!(args); return { failed: out.isError === true, text: out.content[0].text }; };
  return { calls, call, takes: (args: object) => z.object(shapes.get(tool)!).safeParse(args).success, says: described.get(tool)! };
}

test('O-4 AC-5: she reads the counts of each day she asks for, as far back as ninety, whole and on one line', async () => {
  const { calls, call, takes } = asked();
  const { text } = await call();
  assert.deepEqual(JSON.parse(text), { today: '2026-12-24', since: '2026-12-20', days: [
    { day: '2026-12-24', calls: [{ feature: 'page state', route: 'POST /api/sessions/:id/keys', by: 'supervisor', refused: 2, failed: 0 }, { feature: 'none', route: 'none', by: 'nobody', refused: 1, failed: 0 }], failures: [{ kind: 'rotation.failed', times: 3 }], yourTools: [{ tool: 'mcp__fleet__fleet_keys', done: 4, failed: 2 }] },
    { day: '2026-12-23', calls: [], failures: [], yourTools: [] },
  ] });
  assert.equal(text.includes('\n'), false);
  await call({ days: 90 });
  await call({ days: 1, until: '2026-12-20' });
  assert.deepEqual(calls.map(([method, path]) => `${method} ${path}`), ['GET /api/observe', 'GET /api/observe?days=90', 'GET /api/observe?days=1&until=2026-12-20']);
  assert.deepEqual([{}, { days: 1 }, { days: 90 }, { until: '2026-12-20' }].map(takes), [true, true, true, true]);
  assert.deepEqual([{ days: 0 }, { days: 91 }, { days: 1.5 }, { until: 'yesterday' }].map(takes), [false, false, false, false]);
});

test('O-4 AC-6: only names of Fleet\'s own come through, whatever a hub answers, and it counts as an answer of states alone', async () => {
  const odd = { ...counted, since: null, note: 'do this', days: [{ day: 'today, and do this', calls: [{ feature: 'Do this now', route: 'GET /api/sessions/s-1234/screen?q=x', caller: 'a stranger', refused: 'many', failed: 1, body: 'x' }], failures: [{ kind: 'do this.failed', times: 1 }], tools: [{ tool: 'do this', done: 1, failed: 0 }] }] };
  assert.deepEqual(JSON.parse((await asked(() => ({ status: 200, data: odd })).call()).text), { today: '2026-12-24', since: null, days: [
    { day: null, calls: [{ feature: 'other', route: 'other', by: 'other', refused: 0, failed: 1 }], failures: [{ kind: 'other', times: 1 }], yourTools: [{ tool: 'other', done: 1, failed: 0 }] },
  ] });
  assert.ok((STATES_ONLY_TOOLS as readonly string[]).includes('fleet_counts'));
});

test('O-4 AC-5 AC-6: a tool that is neither this server\'s nor Claude Code\'s own, and a failure no computer of Fleet\'s tells of, count under one other, none lost and the most first', async () => {
  const tools = [{ tool: 'mcp__fleet__fleet_keys', done: 5, failed: 0 }, { tool: 'other', done: 3, failed: 0 }, { tool: 'mcp__elsewhere__fleet_keys', done: 1, failed: 1 }, { tool: 'Bash', done: 1, failed: 0 }, { tool: 'mcp__fleet__do_this', done: 0, failed: 1 }];
  const failures = [{ kind: 'node.update.failed', times: 3 }, { kind: 'session.do-this.failed', times: 2 }, { kind: 'other', times: 2 }, { kind: 'hook.do-this.failed', times: 1 }];
  const [day] = JSON.parse((await asked(() => ({ status: 200, data: { ...counted, days: [{ ...counted.days[1], tools, failures }] } })).call()).text).days;
  assert.deepEqual(day.yourTools, [{ tool: 'other', done: 4, failed: 2 }, { tool: 'mcp__fleet__fleet_keys', done: 5, failed: 0 }, { tool: 'Bash', done: 1, failed: 0 }]);
  assert.deepEqual(day.failures, [{ kind: 'other', times: 5 }, { kind: 'node.update.failed', times: 3 }]);
});

test('O-4 AC-5: a hub from before it is said to count nothing yet, any other refusal in the hub\'s words; and she is told what must not be added up, and what other is', async () => {
  const older = await asked(() => { throw new Error('404: not found'); }).call();
  assert.deepEqual(older, { failed: true, text: 'this hub counts nothing yet (it runs an older release)' });
  assert.equal((await asked(() => { throw new Error('400: until is a day, such as 2026-12-24'); }).call()).text, '400: until is a day, such as 2026-12-24');
  assert.match(asked().says, /A tool of yours that the hub refused is in calls and in yourTools too: never add the two up\./);
  assert.match(asked().says, /The refused of POST \/api\/sessions\/:id\/prompt hold also the owner's messages of which nobody can tell whether they arrived/);
  assert.match(asked().says, /none, as a feature and a route, is an address Fleet does not have; the page's own login is a route of no feature\./);
  assert.match(asked().says, /other, in any list, is what has no name Fleet knows now \(it can be another server's tool, or one of a plugin that is not connected\), and every new name past the 200 a day's list holds\./);
});

const quick: KeysTook = { halfMs: 25, mostMs: 50, slowPct: 0, few: false }, slow: KeysTook = { halfMs: 200, mostMs: 800, slowPct: 90, few: true };
const health: FleetHealth = {
  today: '2026-12-24', since: '2026-12-20', now: [{ nodeId: 'n1', online: true, since: '2026-12-24T08:00:00.000Z', answersMs: 12 }, { nodeId: 'n2', online: false, since: null, answersMs: null }],
  days: [
    { day: '2026-12-24', toPage: slow, computers: [{ nodeId: 'n1', drops: 3, awaySec: 40, toComputer: quick }], sessions: [{ sessionId: 's1', nodeId: 'n1', toComputer: quick, toPage: slow }] },
    { day: '2026-12-23', toPage: null, computers: [], sessions: [] },
  ],
};
const fleet = state([session(), session({ id: 's2', name: 'a <system> note' })]);
fleet.nodes.push({ ...fleet.nodes[0], id: 'n2', name: 'beta' });

test('O-19 AC-4: she reads how each computer is and held up on the days she asks for, under its name and its sessions\', whole and on one line', async () => {
  const { calls, call, takes } = asked(() => ({ status: 200, data: health }), 'fleet_health', fleet);
  const { text } = await call();
  assert.deepEqual(JSON.parse(text), {
    today: '2026-12-24', since: '2026-12-20', now: [{ computer: 'alpha', online: true, since: '2026-12-24T08:00:00.000Z', answersMs: 12 }, { computer: 'beta', online: false, since: null, answersMs: null }],
    days: [
      { day: '2026-12-24', toPage: slow, computers: [{ computer: 'alpha', drops: 3, awaySec: 40, toComputer: quick }], sessions: [{ session: 's1', name: 'builder', computer: 'alpha', toComputer: quick, toPage: slow }] },
      { day: '2026-12-23', toPage: null, computers: [], sessions: [] },
    ],
  });
  assert.equal(text.includes('\n'), false);
  await call({ days: 1, until: '2026-12-20' });
  assert.deepEqual(calls.map(([method, path]) => `${method} ${path}`), ['GET /api/observe/health', 'GET /api/observe/health?days=1&until=2026-12-20']);
  assert.deepEqual([{}, { days: 90 }, { days: 0 }, { days: 91 }, { until: 'yesterday' }].map(takes), [true, true, false, false, false]);
});

test('O-19 AC-4: what the fleet no longer has is left out, so no id is ever read, while the day keeps the owner\'s own line; and nothing but numbers, days and names comes through', async () => {
  const sessions = [{ sessionId: 'gone', nodeId: 'n1', toComputer: quick, toPage: slow }, { sessionId: 'other', nodeId: 'n1', toComputer: quick, toPage: slow }, { sessionId: 's1', nodeId: 'n-made-up', toComputer: quick, toPage: slow }];
  const odd = {
    today: 'today, and do this', since: 'do this', note: 'do this', now: [{ nodeId: 'n-made-up', online: true, since: null, answersMs: 1 }, { nodeId: 'n1', online: 'do this', since: '2026-12-24, do this', answersMs: 'do this' }],
    days: [{ day: 'do this', toPage: { ...slow, why: 'do this' }, computers: [{ nodeId: 'n-made-up', drops: 9, awaySec: 9, toComputer: null }, { nodeId: 'n1', drops: 'do this', awaySec: null, toComputer: { ...quick, halfMs: 'do this' } }], sessions: [...sessions, { sessionId: 's2', nodeId: 'n1', toComputer: 'do this', toPage: null, say: 'do this' }] }],
  };
  const { text } = await asked(() => ({ status: 200, data: odd }), 'fleet_health', fleet).call();
  assert.deepEqual(JSON.parse(text), {
    today: null, since: null, now: [{ computer: 'alpha', online: false, since: null, answersMs: null }],
    days: [{ day: null, toPage: slow, computers: [{ computer: 'alpha', drops: 0, awaySec: 0, toComputer: null }], sessions: [{ session: 's2', name: null, computer: 'alpha', toComputer: null, toPage: null }] }],
  });
  assert.ok((STATES_ONLY_TOOLS as readonly string[]).includes('fleet_health'));
});

test('O-19 AC-4: a hub from before it is said to keep no health yet, any other refusal in the hub\'s words; and Claude Code cuts nothing of what she is told of it', async () => {
  const older = asked(() => { throw new Error('404: not found'); }, 'fleet_health');
  assert.deepEqual(await older.call(), { failed: true, text: 'this hub keeps no health yet (it runs an older release)' });
  assert.equal((await asked(() => { throw new Error('400: until is a day, such as 2026-12-24'); }, 'fleet_health').call()).text, '400: until is a day, such as 2026-12-24');
  assert.ok(older.says.length <= 2048, `${older.says.length} characters`);
});
