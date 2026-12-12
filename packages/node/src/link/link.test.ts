// The hub link's redial rule: at once when the hub hands over to a new release, patiently otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redial } from './hub-link.ts';

test('a link handed over to a new hub (1012) redials at once without growing the backoff; others back off', () => {
  assert.deepEqual(redial(1012, 4000), { delay: 50, backoff: 4000 });
  assert.deepEqual(redial(1001, 500), { delay: 500, backoff: 1000 });
  assert.deepEqual(redial(1006, 8000), { delay: 8000, backoff: 10_000 });
  assert.deepEqual(redial(4409, 500), { delay: 10_000, backoff: 10_000 }, 'another daemon with this id: the longest wait');
});
