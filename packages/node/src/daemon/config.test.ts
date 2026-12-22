// What a node makes of its numbers in the environment: a typo never lifts the session cap, nor pings every millisecond.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heartbeatOf, sessionCapOf } from './config.ts';

test('FLEET_MAX_SESSIONS: unset or blank is 8, a whole number is that many, anything else starts no new session and says why', () => {
  assert.deepEqual([undefined, '', ' '].map(sessionCapOf), Array(3).fill({ max: 8, problem: null }));
  assert.deepEqual(sessionCapOf(' 3 '), { max: 3, problem: null });
  assert.deepEqual(sessionCapOf('0'), { max: 0, problem: null });
  for (const typo of ['eight', '8 sessions', '-1', '2.5', '1e3']) {
    const cap = sessionCapOf(typo);
    assert.equal(cap.max, 0, `${typo}: before, Number() gave NaN or a number nobody wrote, and NaN lifted the cap`);
    assert.equal(cap.problem, `FLEET_MAX_SESSIONS=${typo} is not a whole number, 0 or more: no new session starts on this node until it is fixed`);
  }
});

test('FLEET_HEARTBEAT_MS: unset or blank is 15 s, 100 ms at least; one that is no number, or more than a timer can wait, is said and 15 s', () => {
  assert.deepEqual([undefined, '', ' '].map(heartbeatOf), Array(3).fill({ ms: 15_000, problem: null }));
  assert.deepEqual([heartbeatOf('30000'), heartbeatOf('20'), heartbeatOf('0')], [{ ms: 30_000, problem: null }, { ms: 100, problem: null }, { ms: 100, problem: null }]);
  for (const typo of ['15s', 'abc', '-1', '1e10']) {
    assert.deepEqual(heartbeatOf(typo), { ms: 15_000, problem: `FLEET_HEARTBEAT_MS=${typo} is not a number from 0 to 2147483647: using 15000` }, `before: ${Math.max(100, Number(typo))}`);
  }
});
