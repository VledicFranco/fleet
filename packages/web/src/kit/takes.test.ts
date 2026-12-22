// What sessions take, on the page (O-12 AC-1): the words, that a new reading reaches a figure by itself, and that what is not known shows nothing.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, Fragment } from 'react';
import type { NodeResources } from '@fleet/protocol';
import { calls, draw, hub, newPage, wait } from '../page.testkit.ts';
import { ComputerTakes, cpuText, memText, SessionTakes, ZoneTakes } from './index.ts';

beforeEach(newPage);

const reading = (memMb: number, cpuPct: number | null, node: Partial<NodeResources['node']> = {}): { nodes: NodeResources[] } => ({
  nodes: [{ nodeId: 'n1', at: '', tookMs: 1, node: { memMb: 9216, totalMb: 16384, cpuPct: 10, cores: 8, sessionsMb: memMb, limitMb: null, ...node }, sessions: [{ sessionId: 's1', memMb, cpuPct, procs: 2 }] }],
});
const asked = () => calls.filter((c) => c.path === '/api/resources').length;

test('O-12 AC-1: memory in MB up to 999 and then in GB, CPU in whole % of one core', () => {
  assert.deepEqual([0.4, 312.4, 999.4, 999.6, 1024, 7168].map(memText), ['0 MB', '312 MB', '999 MB', '1.0 GB', '1.0 GB', '7.0 GB']);
  assert.deepEqual([cpuText(35.4), cpuText(250, true)], ['35% CPU', '250%']);
});

test('O-12 AC-1: a session\'s figure is its memory alone in its first reading, then with its CPU, and follows each reading; the page asks once for all of them, every 10 s', async () => {
  hub.set('/api/resources', () => reading(1229, null));
  const p = await draw(h(Fragment, null, h(SessionTakes, { id: 's1' }), h(ZoneTakes, { id: 'n1' })));
  await wait(20);
  assert.deepEqual([p.text('session-takes'), p.text('zone-takes'), asked()], ['1.2 GB', '1.2 GB', 1]);
  hub.set('/api/resources', () => reading(312, 35));
  await wait(10_000);
  assert.deepEqual([p.text('session-takes'), p.text('zone-takes'), asked()], ['312 MB · 35% CPU', '312 MB', 2]);
  await p.show(h(SessionTakes, { id: 's1', short: true }));
  assert.equal(p.text('session-takes'), '312 MB 35%');
  await p.close();
  await wait(30_000);
  assert.equal(asked(), 2, 'nothing shows a figure: nothing is asked');
});

test('O-12 AC-1: what is not known shows nothing, never an old figure or a zero: another session, a hub that fails or is from before it', async () => {
  hub.set('/api/resources', () => reading(312, 35));
  const p = await draw(h(Fragment, null, h(SessionTakes, { id: 's1' }), h(ComputerTakes, { id: 'n1' })));
  await wait(20);
  assert.equal(p.text('session-takes'), '312 MB · 35% CPU');
  hub.set('/api/resources', () => { throw new Error('away'); });
  await wait(10_000);
  assert.deepEqual([p.text('session-takes'), p.text('computer-takes')], [null, null]);
  hub.delete('/api/resources'); // answers {}
  await wait(10_000);
  assert.equal(p.text('session-takes'), null);
  hub.set('/api/resources', () => reading(312, 35));
  await wait(10_000);
  assert.equal(p.text('session-takes'), '312 MB · 35% CPU');
  await p.show(h(SessionTakes, { id: 'other' }));
  assert.equal(p.text('session-takes'), null);
  await p.close();
});

test('O-12 AC-1: a page nobody looks at asks for nothing', async () => {
  hub.set('/api/resources', () => reading(312, 35));
  const p = await draw(h(SessionTakes, { id: 's1' })), before = asked();
  Object.assign(document, { hidden: true });
  try { await wait(30_000); assert.equal(asked(), before); } finally { Object.assign(document, { hidden: false }); }
  await wait(10_000);
  assert.equal(asked(), before + 1);
  await p.close();
});

test('O-12 AC-1: a computer says what its sessions take of the owner\'s limit, and past it that it starts no new worker, and why', async () => {
  const both = h(Fragment, null, h(ZoneTakes, { id: 'n1' }), h(ComputerTakes, { id: 'n1' }));
  hub.set('/api/resources', () => reading(1229, 1, { limitMb: 7168, refuses: null }));
  const p = await draw(both);
  await wait(20);
  assert.deepEqual([p.text('zone-takes'), p.text('computer-takes')], ['1.2 GB of 7.0 GB', 'Its sessions take 1.2 GB of 7.0 GB, your limit · 9.0 GB of 16.0 GB memory in use']);
  hub.set('/api/resources', () => reading(8192, 1, { limitMb: 7168, refuses: 'node memory cap reached' }));
  await wait(10_000);
  assert.deepEqual([p.text('zone-takes'), p.text('computer-full')], ['no room', 'It starts no new worker: node memory cap reached']);
  await p.close();
});
