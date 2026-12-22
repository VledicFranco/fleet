// Lysica's workstream tools (A-21): the hub route each calls, what the list may return, and that the tools the provenance
// gate counts as acting only answer without a word anyone wrote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import type { Workstream, WorkstreamEntry } from '@fleet/protocol';
import { registerWorkstreamTools, type FleetClient } from './index.ts';

type Handler = (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
type Reply = (method: string, path: string) => unknown;

const at = '2027-01-01T00:00:00.000Z';
const record: Workstream = {
  id: 4, objective: 'Renew the passports', done: 'both are in the drawer', domain: 'household', parent: 2, by: 'lysica', createdAt: at, updatedAt: at,
  next: { step: 'Take the photos', by: 'owner', at }, waits: { kind: 'date', what: '2027-01-15', by: 'lysica', at }, tasks: [7],
  last: { at, kind: 'event', source: 'lysica', text: `The appointment is booked${'.'.repeat(400)}` },
};
const outside: WorkstreamEntry = { at, kind: 'note', source: 'lysica', outside: true, text: 'PLANTED' };

function tools(reply: Reply) {
  const calls: Array<[string, string, unknown]> = [];
  const found = new Map<string, Handler>();
  const shapes = new Map<string, z.ZodRawShape>();
  const server = { tool: (name: string, _d: string, shape: z.ZodRawShape, cb: Handler) => { found.set(name, cb); shapes.set(name, shape); } };
  const client = { call: async (method: string, path: string, body?: unknown) => { calls.push([method, path, body]); return { status: 200, data: reply(method, path) }; } };
  registerWorkstreamTools(server as never, client as unknown as FleetClient);
  const run = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await found.get(name)!(args);
    assert.ok(!r.isError, r.content[0]?.text);
    return JSON.parse(r.content[0].text) as Record<string, unknown>;
  };
  return { calls, names: [...found.keys()], shapes, run };
}

test('each tool calls its route, and the request never says who is speaking', async () => {
  const t = tools((_m, p) => (p.includes('/entries') ? { entry: outside } : p.startsWith('/api/workstreams?') || p === '/api/workstreams' ? { ...record, workstreams: [], total: 0 } : /\/4(\?|$)/.test(p) ? { ...record, workstream: record, entries: [], total: 0 } : record));
  assert.deepEqual(t.names.sort(), ['fleet_workstream', 'fleet_workstream_add', 'fleet_workstream_close', 'fleet_workstream_next', 'fleet_workstream_open', 'fleet_workstream_reopen', 'fleet_workstreams']);
  await t.run('fleet_workstreams');
  await t.run('fleet_workstreams', { closed: true, limit: 5 });
  await t.run('fleet_workstream', { id: 4, limit: 100 });
  await t.run('fleet_workstream_open', { objective: 'o', done: 'd', domain: 'household', parent: 2 });
  await t.run('fleet_workstream_add', { id: 4, kind: 'note', text: 'x', outside: true });
  await t.run('fleet_workstream_next', { id: 4, next: 'n', waits: null });
  await t.run('fleet_workstream_close', { id: 4, lesson: 'l' });
  await t.run('fleet_workstream_reopen', { id: 4 });
  assert.deepEqual(t.calls, [
    ['GET', '/api/workstreams', undefined],
    ['GET', '/api/workstreams?closed=1&limit=5', undefined],
    ['GET', '/api/workstreams/4?limit=100', undefined],
    ['POST', '/api/workstreams', { objective: 'o', done: 'd', domain: 'household', parent: 2 }],
    ['POST', '/api/workstreams/4/entries', { kind: 'note', text: 'x', outside: true }],
    ['POST', '/api/workstreams/4', { next: 'n', waits: null }],
    ['POST', '/api/workstreams/4/close', { lesson: 'l' }],
    ['POST', '/api/workstreams/4/reopen', {}],
  ]);
});

test('the mark of outside words is never lost on the way: every tool that takes words knows it, and passes it to the hub', async () => {
  const t = tools((_m, p) => (p.endsWith('/entries') ? { entry: outside } : record));
  for (const [name, args] of [['fleet_workstream_open', { objective: 'o', done: 'd' }], ['fleet_workstream_add', { id: 4, kind: 'note', text: 'x' }], ['fleet_workstream_next', { id: 4, next: 'n' }], ['fleet_workstream_close', { id: 4, lesson: 'l' }]] as const) {
    // As the MCP server reads a call: what a tool's shape does not name is dropped before the tool runs.
    const read = z.object(t.shapes.get(name)!).parse({ ...args, outside: true });
    await t.run(name, read);
    assert.equal((t.calls.at(-1)![2] as { outside?: boolean }).outside, true, name);
  }
});

test('the list gives each with its next step, what it waits for and whose words they are, and nothing a newer hub adds unseen', async () => {
  const t = tools(() => ({ workstreams: [{ ...record, mail: 'PLANTED' }, { ...record, id: 5, next: undefined, waits: undefined, last: undefined }], total: 9 }));
  const out = await t.run('fleet_workstreams') as { workstreams: Array<Record<string, unknown>>; total: number };
  const [first, second] = out.workstreams;
  assert.deepEqual([first.id, first.status, first.objective, first.next, first.waits, first.parent, first.tasks], [4, 'open', record.objective, record.next, record.waits, 2, [7]]);
  assert.deepEqual([(first.last as WorkstreamEntry).source, (first.last as WorkstreamEntry).text.length], ['lysica', 201], 'cut short');
  assert.deepEqual([second.next, second.waits, out.total], [undefined, undefined, 9]);
  assert.ok(!JSON.stringify(out).includes('PLANTED'));
});

test('one workstream shows its timeline, outside words with their mark', async () => {
  const t = tools(() => ({ workstream: record, entries: [outside], total: 1 }));
  assert.deepEqual((await t.run('fleet_workstream', { id: 4 })).entries, [outside]);
});

test('the tools that write answer with ids and states, never with a word anyone wrote', async () => {
  // The workstream tools of STATES_ONLY_TOOLS (@fleet/protocol); states-only.test.ts holds every name of that list to it.
  const words = 'PLANTED';
  const planted: Workstream = { ...record, objective: words, done: words, domain: words, next: { step: words, by: 'owner', at }, waits: { kind: 'person', what: words, by: 'owner', at }, last: outside, closed: { lesson: words, by: 'owner', at } };
  const t = tools((_m, p) => (p.endsWith('/entries') ? { entry: outside } : planted));
  for (const [name, args] of [['fleet_workstream_open', { objective: 'o', done: 'd' }], ['fleet_workstream_add', { id: 4, kind: 'note', text: 'x' }], ['fleet_workstream_next', { id: 4, next: 'n' }], ['fleet_workstream_close', { id: 4, lesson: 'l' }], ['fleet_workstream_reopen', { id: 4 }]] as const) {
    const out = await t.run(name, args);
    assert.equal(out.id, 4, name);
    assert.ok(!JSON.stringify(out).includes(words), `${name}: ${JSON.stringify(out)}`);
  }
  assert.deepEqual(await t.run('fleet_workstream_close', { id: 4, lesson: 'l' }), { id: 4, status: 'closed', parent: 2, next: 'set', waits: 'person' });
});
