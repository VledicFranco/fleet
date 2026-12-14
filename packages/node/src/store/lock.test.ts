import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockHolder } from './index.ts';

const ps = (ppid: number, command = 'node fleet-node') => ({ pid: 50, ppid, pgid: 50, command });

test('a lock held by a live node is live, by a dead or recycled pid stale', () => {
  const held = { pid: 50, command: 'node fleet-node' };
  assert.equal(lockHolder(held, 99, true, ps(1)), 'live', 'no keeper recorded: a second node on the data dir');
  assert.equal(lockHolder(held, 99, false, undefined), 'stale', 'dead');
  assert.equal(lockHolder(held, 99, true, ps(1, 'vim notes.txt')), 'stale', 'its pid runs something else now');
  assert.equal(lockHolder(held, 99, true, undefined), 'live', 'without ps, a live pid is taken at its word');
  assert.equal(lockHolder({ pid: 99 }, 99, true, ps(1)), 'stale', 'our own pid');
  assert.equal(lockHolder({}, 99, true, undefined), 'stale', 'garbage');
});

test('a lock held by a node whose keeper is gone is orphaned (it is stopping): one still under its keeper is live', () => {
  const held = { pid: 50, command: 'node fleet-node', keeper: 40 };
  assert.equal(lockHolder(held, 99, true, ps(40)), 'live', 'its keeper still runs it: two keepers for one node');
  assert.equal(lockHolder(held, 99, true, ps(1)), 'orphaned', 'its keeper was killed hard: it was handed to init');
  assert.equal(lockHolder(held, 99, true, undefined), 'live', 'without ps: taken at its word');
});
