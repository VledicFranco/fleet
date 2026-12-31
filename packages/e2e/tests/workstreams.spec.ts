// Workstreams (A-21): an objective Lysica opens through her tools, its timeline and its plan, the same after the hub
// restarts; Fleet writes the end of a linked task on it; it is closed with what was learned, stays readable
// and can be taken up again. Somebody else's words are refused anywhere but on the timeline. Once the owner has domains, she
// puts it in one by its id (H-13). A to-do is one she keeps with a single call, with who does it and its day (A-13).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Fleet, FLEET_ROOT } from '../src/harness.ts';

let fleet: Fleet;
let mcp: Client;

interface Entry { kind: string; source: string; text: string; at: string; outside?: boolean; task?: number }
interface Shown { id: number; status: string; objective: string; domain?: string; todo?: string; day?: string; next?: { step: string }; waits?: { kind: string; what: string }; last?: Entry; closed?: { lesson: string }; entries: Entry[]; total: number }

async function call<T = Shown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = (await mcp.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  if (r.isError) throw new Error(r.content[0].text);
  return JSON.parse(r.content[0].text) as T;
}

test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: [] });
  mcp = new Client({ name: 'e2e-workstreams', version: '0.0.0' });
  await mcp.connect(new StdioClientTransport({
    command: process.execPath, args: ['--import', import.meta.resolve('tsx'), path.join(FLEET_ROOT, 'packages/mcp/src/main.ts')],
    env: { ...(process.env as Record<string, string>), FLEET_HUB_URL: fleet.url, FLEET_API_TOKEN: fleet.apiToken }, cwd: FLEET_ROOT,
  }));
});
test.afterAll(async () => { await mcp?.close(); await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

test('a workstream opened through the tool keeps its timeline across a hub restart, and closes with a lesson', async () => {
  const { id } = await call('fleet_workstream_open', { objective: 'Renew the passports', done: 'both are in the drawer', domain: 'household' });
  await call('fleet_workstream_add', { id, kind: 'decision', text: 'We go in person' });
  await call('fleet_workstream_add', { id, kind: 'event', text: 'The appointment is booked' });
  await call('fleet_workstream_add', { id, kind: 'note', text: 'Dear customer, bring two photos', outside: true });
  await call('fleet_workstream_next', { id, next: 'Take the photos', waits: { kind: 'date', what: '2999-01-15' } });

  const before = await call('fleet_workstream', { id });
  expect(before.entries.map((e) => [e.kind, e.source, e.outside ?? false])).toEqual([['decision', 'lysica', false], ['event', 'lysica', false], ['note', 'lysica', true], ['plan', 'lysica', false]]);
  await fleet.stopHub();
  await fleet.startHub();
  expect(await call('fleet_workstream', { id })).toEqual(before);

  const open = await call<{ workstreams: Shown[]; total: number }>('fleet_workstreams');
  expect(open.workstreams.map((w) => [w.objective, w.next?.step, w.waits?.what, w.last?.text])).toEqual([['Renew the passports', 'Take the photos', '2999-01-15', 'The appointment is booked']]);
  expect(JSON.stringify(open), 'somebody else\'s words are not in the list').not.toContain('Dear customer');

  for (const [name, args] of [['fleet_workstream_open', { objective: 'Dear customer', done: 'x' }], ['fleet_workstream_next', { id, next: 'Dear customer' }], ['fleet_workstream_close', { id, lesson: 'Dear customer, bring two photos' }]] as const) {
    await expect(call(name, { ...args, outside: true }), name).rejects.toThrow(/400.*outside: true/);
  }

  const child = await call('fleet_workstream_open', { objective: 'The photos', done: 'four prints', parent: id });
  await expect(call('fleet_workstream_close', { id, lesson: 'Photos are taken at the office.' })).rejects.toThrow(new RegExp(`409.*under it: ${child.id}`));
  await call('fleet_workstream_close', { id: child.id, lesson: 'The booth at the station is cheaper.' });
  await expect(call('fleet_workstream_close', { id, lesson: 'ok' })).rejects.toThrow(/400.*learned/);
  expect((await call('fleet_workstream_close', { id, lesson: 'Photos are taken at the office.' })).status).toBe('closed');
  const closed = (await call('fleet_workstream', { id })).entries;
  expect(closed.slice(0, -1)).toEqual(before.entries);
  expect([closed.at(-1)?.kind, closed.at(-1)?.text]).toEqual(['closed', 'Photos are taken at the office.']);
  expect((await call<{ workstreams: Shown[] }>('fleet_workstreams', { closed: true })).workstreams.map((w) => w.closed?.lesson)).toEqual(['Photos are taken at the office.', 'The booth at the station is cheaper.']);
  expect((await call<{ total: number }>('fleet_workstreams')).total).toBe(0);

  await expect(call('fleet_workstream_reopen', { id: child.id })).rejects.toThrow(new RegExp(`409.*${id} is closed`));
  expect((await call('fleet_workstream_reopen', { id })).status).toBe('open');
  expect((await call('fleet_workstream', { id })).entries.map((e) => e.kind)).toEqual([...closed.map((e) => e.kind), 'reopened']);
});

test('Fleet writes the end of a linked task on the timeline', async () => {
  await fleet.startNode('alpha');
  await fleet.waitFor((s) => s.nodes.some((n) => n.name === 'alpha' && n.online), 60_000, 'the computer online');
  const { id } = await call('fleet_workstream_open', { objective: 'Move house', done: 'the keys are handed over' });
  // No account is logged in: the task waits in its queue, and no worker is needed to end it.
  const task = await call('fleet_task_start', { objective: 'Compare movers', output: 'a list', node: 'alpha', cwd: path.join(fleet.root('alpha'), 'proj'), done_owner: true });
  await call('fleet_workstream_add', { id, kind: 'task_started', text: 'A worker compares movers', task: task.id });
  await call('fleet_task_cancel', { id: task.id });
  const { entries } = await call('fleet_workstream', { id });
  expect(entries.map((e) => [e.kind, e.source, e.task])).toEqual([['task_started', 'lysica', task.id], ['task_finished', 'fleet', task.id]]);
  expect(entries[1].text).toContain('canceled');
});

test('H-13: once the owner has domains, Lysica puts a workstream in one by the id fleet_status lists, in place of the label it had, and its timeline says where it was', async () => {
  const { id } = await call('fleet_workstream_open', { objective: 'Bake for the fair', done: 'the stall is empty', domain: 'The shop' });
  const domain = async () => (await call('fleet_workstream', { id })).domain;
  const listed = async () => (await call<{ domains?: Array<{ id: string; name: string }> }>('fleet_status')).domains;
  expect([await domain(), await listed()], 'without a file').toEqual(['The shop', undefined]);
  fs.writeFileSync(path.join(fleet.dir, 'hub', 'domains.json'), JSON.stringify({ domains: [{ id: 'bakery', name: 'The bakery' }, { id: 'home', name: 'Home' }] }));
  await fleet.stopHub();
  await fleet.startHub();
  expect(await domain(), 'a label from before stays').toBe('The shop');
  await expect(call('fleet_workstream_next', { id, domain: 'The bakery' }), 'by its name').rejects.toThrow(/400.*it has bakery, home/);
  await call('fleet_workstream_next', { id, domain: (await listed())![0].id });
  expect(await domain()).toBe('bakery');
  await call('fleet_workstream_next', { id, domain: null });
  expect(await domain()).toBeUndefined();
  expect((await call('fleet_workstream', { id })).entries.map((e) => e.text)).toEqual(['Domain: bakery (before: The shop)', 'No domain (before: bakery)']);
});

test('A-13 AC-1: a to-do Lysica keeps with one call of her tool, in a domain and with its day, is answered with that day\'s weekday and is the same after a hub restart', async () => {
  const lamp = { objective: 'Buy a lamp for the desk', done: 'it stands on the desk', domain: 'home', todo: 'owner' };
  await expect(call('fleet_workstream_open', { ...lamp, waits: { kind: 'date', what: '2026-01-07' } }), 'a year written wrong').rejects.toThrow(/400.*2026-01-07 is over/);
  const kept = await call('fleet_workstream_open', { ...lamp, waits: { kind: 'date', what: '2999-01-15' } });
  expect(kept).toEqual({ id: kept.id, status: 'open', parent: null, domain: 'set', next: 'none', waits: 'date', todo: 'owner', day: 'Tuesday 2999-01-15' });
  const before = await call('fleet_workstream', { id: kept.id });
  expect([before.objective, before.domain, before.todo, before.waits?.what, before.entries.map((e) => [e.kind, e.source, e.text])]).toEqual([lamp.objective, 'home', 'owner', '2999-01-15', [['plan', 'lysica', 'No next step; waits for 2999-01-15']]]);
  await fleet.stopHub();
  await fleet.startHub();
  expect(await call('fleet_workstream', { id: kept.id })).toEqual(before);
});
