import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FromKeeper, NODE_EXIT_HELD, NODE_EXIT_REFUSED } from './index.ts';

test('a committed release is heard whatever its changes say: from an older keeper without them, or ones that do not read', () => {
  // The keeper is not released with the hub, so each must take the other's messages; a `committed` not taken would leave
  // every computer on the old release.
  const committed = { t: 'committed', release: 'b'.repeat(40), previous: 'a'.repeat(40) };
  const changes = { subjects: ['One change'], total: 1, dropped: 0 };
  assert.deepEqual(FromKeeper.parse(committed), committed);
  assert.deepEqual(FromKeeper.parse({ ...committed, changes }), { ...committed, changes });
  assert.deepEqual(FromKeeper.parse({ ...committed, changes: { commits: 3 } }), { ...committed, changes: undefined });
});

test('how a release ended is heard again as it was said the first time, whatever its changes say', () => {
  const ended = { t: 'committed', release: 'b'.repeat(40), previous: null, id: 'one' };
  const again = { t: 'release.again', at: '2026-01-01T00:00:00.000Z', ended };
  assert.deepEqual(FromKeeper.parse(again), again);
  assert.deepEqual(FromKeeper.parse({ ...again, ended: { ...ended, changes: 3 } }), { ...again, ended: { ...ended, changes: undefined } });
});

test('a node\'s exit codes for its keeper keep their numbers: keepers read them from nodes of other commits', () => {
  // A keeper reading a renumbered "held" as a crash would, after three, send the release back (ADR-006).
  assert.equal(NODE_EXIT_REFUSED, 2);
  assert.equal(NODE_EXIT_HELD, 3);
});
