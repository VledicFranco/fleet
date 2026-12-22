// What a computer's zone says its sessions take (O-12), as the page draws it from each reading.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { draw, hub, newPage, reading, wait } from '../page.testkit.ts';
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
