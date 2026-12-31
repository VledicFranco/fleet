// What a computer's zone says its sessions take (O-12), as the page draws it from each reading.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { draw, hub, newPage, reading, wait } from '../page.testkit.ts';
import { useFull } from '../kit/index.ts';
import { ZoneTakes } from './takes.tsx';

beforeEach(newPage);

test('O-12 AC-1: a computer\'s zone says what its sessions take together and follows each reading, and nothing while that is not known', async () => {
  hub.set('/api/resources', () => reading(1229, null));
  const p = await draw(h(ZoneTakes, { id: 'n1' }));
  await wait(20);
  assert.equal(p.text('zone-takes'), '1.2 GB');
  hub.set('/api/resources', () => reading(312, 35));
  await wait(10_000);
  assert.equal(p.text('zone-takes'), '312 MB');
  hub.set('/api/resources', () => { throw new Error('away'); });
  await wait(10_000);
  assert.equal(p.text('zone-takes'), null);
  await p.close();
});

test('O-12 AC-1: a computer says what its sessions take of the owner\'s limit, and past it that it starts no new worker, and why', async () => {
  const says = () => [p.text('zone-takes'), p.props('zone-takes').title];
  hub.set('/api/resources', () => reading(1229, 1, { limitMb: 7168, refuses: null }));
  const p = await draw(h(ZoneTakes, { id: 'n1' }));
  await wait(20);
  assert.deepEqual(says(), ['17% full', 'Its sessions take 1.2 GB of 7.0 GB, your limit']);
  hub.set('/api/resources', () => reading(8192, 1, { limitMb: 7168, refuses: 'node memory cap reached: its sessions take 8192 MB' }));
  await wait(10_000);
  assert.deepEqual(says(), ['no room', 'It starts no new worker: its sessions take more than your limit']);
  // A limit the owner wrote wrong: the node sends none, and refuses.
  hub.set('/api/resources', () => reading(312, 1, { refuses: 'node memory cap unreadable: 4gb' }));
  await wait(10_000);
  assert.deepEqual(says(), ['fix limit', 'It starts no new worker: your limit cannot be read: 4gb']);
  await p.close();
});

test('O-12 AC-2: a computer past its limit, or whose limit cannot be read, is the owner\'s to act on; one where sessions just started, or a short check of Fleet\'s own runs, has no room for now, and is not', async () => {
  const Full = () => h('i', { 'data-testid': 'full' }, [...(useFull() ?? ['not known'])].join());
  const says = () => [p.text('full'), p.text('zone-takes')];
  const now = (refuses: string | null, limitMb: number | null = 4000) => hub.set('/api/resources', () => reading(2760, 1, { limitMb, refuses }));
  now('node memory cap held: its sessions take 2760 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB), but 2 just started and will grow, so they count as 4500 MB for now');
  const p = await draw(h('div', null, h(Full), h(ZoneTakes, { id: 'n1' })));
  await wait(20);
  assert.deepEqual(says(), ['', 'no room']);
  now('node memory cap reached: its sessions take 4100 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB)');
  await wait(10_000);
  assert.deepEqual(says(), ['n1', 'no room']);
  now('node memory cap unreadable: FLEET_MAX_MEMORY_MB=4gb is not a whole number of MB from 1 to 1000000', null);
  await wait(10_000);
  assert.deepEqual(says(), ['n1', 'fix limit']);
  // What a node says while only a check of its own passes the limit (packages/node/src/resources/rules.test.ts has the same words).
  now('node memory cap held: its sessions take 6000 MB and may take 1000 MB together (FLEET_MAX_MEMORY_MB)', 1000);
  await wait(10_000);
  assert.deepEqual(says(), ['', 'no room']);
  // One that did not end is the owner's to act on.
  now('node memory cap reached: with a check of Fleet\'s own that did not end, its sessions take 6000 MB and may take 1000 MB together (FLEET_MAX_MEMORY_MB)', 1000);
  await wait(10_000);
  assert.deepEqual(says(), ['n1', 'no room']);
  // A reading that fails is none: that is neither «none is full» nor what the last one said (H-22).
  hub.set('/api/resources', () => { throw new TypeError('Failed to fetch'); });
  await wait(10_000);
  assert.equal(p.text('full'), 'not known');
  now(null);
  await wait(10_000);
  assert.deepEqual(says(), ['', '69% full']);
  await p.close();
});
