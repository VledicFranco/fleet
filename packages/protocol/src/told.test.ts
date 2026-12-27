// Which ended work the owner has yet to hear of (A-25): the one rule the hub and the page go by.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endUnseen } from './told.ts';

test('A-25 AC-5: an end is unseen while she is still to be told of it, and until a reply of hers after that was seen; one nobody is told of never is', () => {
  assert.deepEqual([null, 10, undefined].map((toldIn) => [0, 9, 10, 11].map((seen) => endUnseen({ toldIn }, seen))), [[true, true, true, true], [true, true, false, false], [false, false, false, false]]);
});
