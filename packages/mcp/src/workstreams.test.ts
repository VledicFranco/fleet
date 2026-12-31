// Lysica's workstream tools (A-21): the hub route each calls, what the list may return, and that the tools the provenance
// gate counts as acting only answer without a word anyone wrote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { EVENT_LIMITS, type Workstream, type WorkstreamEntry } from '@fleet/protocol';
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
  const says = new Map<string, string>();
  const server = { tool: (name: string, description: string, shape: z.ZodRawShape, cb: Handler) => { found.set(name, cb); shapes.set(name, shape); says.set(name, description); } };
  const client = { call: async (method: string, path: string, body?: unknown) => { calls.push([method, path, body]); return { status: 200, data: reply(method, path) }; } };
  registerWorkstreamTools(server as never, client as unknown as FleetClient);
  const run = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await found.get(name)!(args);
    assert.ok(!r.isError, r.content[0]?.text);
    return JSON.parse(r.content[0].text) as Record<string, unknown>;
  };
  return { calls, names: [...found.keys()], shapes, says, run };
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

test('V-13 AC-8: the tool that sets what a workstream waits for says that a day brings it back to her by itself', () => {
  const says = tools(() => record).says.get('fleet_workstream_next')!;
  assert.match(says, /waits for a day comes back to you by itself as that day begins for the owner/);
  assert.match(says, /the same day set again does not\./, 'nor that it does so more than once');
  // Ten fewer than the event door remembers a decision (hub reminders/rules.ts): a year written wrong would wait in silence.
  assert.ok(says.includes(` A day ${EVENT_LIMITS.decidedDays - 10} or more days ago brings nothing at once: check the year.`));
});

test('V-13 AC-9: the tool that shows one workstream says what to do with one that came back: its next step, a new one, or a card for the owner unless one of it waits already', () => {
  const says = tools(() => record).says.get('fleet_workstream')!;
  assert.match(says, /One that came back to you, by an event workstream\.due .+ or workstream\.quiet .+: take its next step, set a new one with fleet_workstream_next, or, .+, ask them with fleet_card_ask, unless a card of it waits already\./);
  assert.match(says, /settle the event as attached to it, before you close it/, 'the hub refuses an event for a closed one');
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

test('H-13: she gives a workstream one of the owner\'s domains by its id, as she opens it or later, and takes it away with null', async () => {
  const t = tools(() => record);
  // As the MCP server reads a call: what a tool's shape does not name is dropped before the tool runs.
  const run = (name: string, args: Record<string, unknown>) => t.run(name, z.object(t.shapes.get(name)!).parse(args));
  await run('fleet_workstream_open', { objective: 'o', done: 'd', domain: 'home' });
  await run('fleet_workstream_next', { id: 4, domain: 'bakery' });
  await run('fleet_workstream_next', { id: 4, domain: null });
  assert.deepEqual(t.calls.map((c) => c[2]), [{ objective: 'o', done: 'd', domain: 'home' }, { domain: 'bakery' }, { domain: null }]);
  for (const name of ['fleet_workstream_open', 'fleet_workstream_next']) assert.match((t.shapes.get(name)!.domain as z.ZodType).description ?? '', /^the id of one of the owner's domains \(fleet_status lists them\)/, name);
});

test('H-13: the tools that write say whether a workstream is in a domain, never which; and that one she gave did not take, on a hub from before that sets the rest and drops it', async () => {
  let domain: string | undefined;
  const t = tools(() => ({ ...record, domain }));
  const says = async (name: string, args: Record<string, unknown>, now: string | undefined) => { domain = now; return (await t.run(name, args)).domain; };
  assert.equal(await says('fleet_workstream_open', { objective: 'o', done: 'd', domain: 'home' }, 'home'), 'set');
  assert.equal(await says('fleet_workstream_open', { objective: 'o', done: 'd' }, undefined), 'none');
  assert.equal(await says('fleet_workstream_next', { id: 4, domain: 'home' }, 'home'), 'set');
  assert.equal(await says('fleet_workstream_next', { id: 4, next: 'n' }, 'home'), 'set', 'none was given');
  for (const none of [null, '', 'default']) assert.equal(await says('fleet_workstream_next', { id: 4, domain: none }, undefined), 'none', String(none));
  for (const [given, now] of [['home', undefined], ['home', 'bakery'], [null, 'bakery'], ['default', 'bakery']] as const) {
    assert.match(String(await says('fleet_workstream_next', { id: 4, next: 'n', domain: given }, now)), /^unchanged/, `${given} on ${now}`);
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

test('A-21 AC-5: outside words added through the tool are nowhere in the list\'s whole answer, which gives each next step and what it waits for', async () => {
  // A stand-in hub that keeps what the tools send it and, as the real one, never makes a marked entry `last`. It sends the
  // timeline with each record too, which the real one does not.
  const entries: WorkstreamEntry[] = [];
  const t = tools((method, p) => {
    if (method === 'POST') {
      const entry: WorkstreamEntry = { at, source: 'lysica', ...(t.calls.at(-1)![2] as Pick<WorkstreamEntry, 'kind' | 'text' | 'outside'>) };
      entries.push(entry);
      return { entry };
    }
    if (p === '/api/workstreams/4') return { workstream: record, entries, total: entries.length };
    return { workstreams: [{ ...record, last: entries.filter((e) => !e.outside).at(-1), entries }], total: 1 };
  });
  // As the MCP server reads a call: what the tool's shape does not name is dropped before it runs.
  const add = (args: Record<string, unknown>) => t.run('fleet_workstream_add', z.object(t.shapes.get('fleet_workstream_add')!).parse({ id: 4, ...args }));
  await add({ kind: 'event', text: 'The office answered' });
  for (const kind of ['note', 'event', 'decision']) await add({ kind, text: `PLANTED ${kind}`, outside: true });
  for (const args of [{}, { closed: true }, { limit: 1 }]) {
    const out = await t.run('fleet_workstreams', args) as { workstreams: Array<Record<string, unknown>> };
    assert.ok(!JSON.stringify(out).includes('PLANTED'), JSON.stringify(out));
    assert.deepEqual(out.workstreams.map((w) => [w.next, w.waits, (w.last as WorkstreamEntry).text]), [[record.next, record.waits, 'The office answered']]);
  }
  assert.equal(JSON.stringify(await t.run('fleet_workstream', { id: 4 })).split('PLANTED').length - 1, 3, 'they were kept: the timeline has them');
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
  assert.deepEqual(await t.run('fleet_workstream_close', { id: 4, lesson: 'l' }), { id: 4, status: 'closed', parent: 2, domain: 'set', next: 'set', waits: 'person' });
});
