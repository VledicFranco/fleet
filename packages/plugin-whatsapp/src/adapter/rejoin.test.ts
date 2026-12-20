// What each end of a connection means: the same keys again, a new code, or a stop the owner can read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { afterEnd, type Ended } from './rejoin.ts';

const end = (o: Partial<Ended>, chance = 0.5) => afterEnd({ status: 408, linked: true, shown: false, fails: 1, rounds: 0, ...o }, chance);

test('linked: lost connections come back, later each time, and never more than minutes apart', () => {
  assert.deepEqual(end({ status: 515 }), { again: 0 }, 'WhatsApp asks for it right after a phone accepts the device');
  assert.deepEqual(end({ status: 515, fails: 4 }), { again: 16_000 }, 'but not round and round');
  for (const status of [408, 428, 500, 503, undefined]) assert.deepEqual(end({ status }), { again: 2000 }, String(status));
  assert.deepEqual([2, 3, 4, 30, 5000].map((fails) => end({ fails })),
    [{ again: 4000 }, { again: 8000 }, { again: 16_000 }, { again: 300_000 }, { again: 300_000 }]);
  assert.notDeepEqual(end({}, 0), end({}, 1), 'not everybody at once');
});

test('linked: what coming back cannot mend stops, each with its reason', () => {
  for (const [status, why] of [
    [401, 'logged-out'], [403, 'logged-out'], [406, 'logged-out'], [440, 'replaced'], [402, 'limited'], [405, 'outdated'], [409, 'outdated'], [411, 'outdated'],
  ] as const) assert.deepEqual(end({ status }), { stop: why }, String(status));
});

test('not linked: a code nobody takes is renewed a few times, and then waits for the owner', () => {
  assert.deepEqual(end({ linked: false, shown: true, rounds: 1 }), { fresh: 0 });
  assert.deepEqual(end({ linked: false, shown: true, rounds: 2 }), { fresh: 0 });
  assert.deepEqual(end({ linked: false, shown: true, rounds: 3 }), { stop: 'unscanned' });
  assert.deepEqual(end({ linked: false }), { fresh: 2000 });
  assert.deepEqual(end({ linked: false, fails: 3 }), { stop: 'unreachable' });
  assert.deepEqual(end({ linked: false, status: 405 }), { stop: 'outdated' });
  assert.deepEqual(end({ linked: false, status: 401, shown: true, rounds: 1 }), { fresh: 0 }, 'keys nobody accepted are not lost');
});
