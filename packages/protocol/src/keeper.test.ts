import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NODE_EXIT_HELD, NODE_EXIT_REFUSED } from './keeper.ts';

test('a node\'s exit codes for its keeper keep their numbers: keepers and nodes of other commits read them', () => {
  // A keeper reading a renumbered "held" as a crash would, after three, send the release back (ADR-006).
  assert.equal(NODE_EXIT_REFUSED, 2);
  assert.equal(NODE_EXIT_HELD, 3);
});
