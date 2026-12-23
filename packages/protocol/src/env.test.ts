// The one reader of a number in the environment: what it takes, and that nothing it does not take passes in silence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numberEnv, type NumberRule } from './index.ts';

const read = (raw: string | undefined, rule: NumberRule) => { const said: string[] = []; return [numberEnv({ X: raw }, 'X', rule, (w) => said.push(w)), ...said]; };

test('a number in the environment: unset or blank is none, one within the rule is taken, any other is told and never taken', () => {
  for (const none of [undefined, '', '  ']) assert.deepEqual(read(none, { min: 0, max: 10 }), [undefined]);
  assert.deepEqual([read('0', { min: 0, max: 10 }), read(' 10 ', { min: 0, max: 10, whole: true }), read('0.5', { min: 0, max: 1 }), read('6000', { min: 1, max: 1_000_000, whole: true })], [[0], [10], [0.5], [6000]]);
  for (const bad of ['8x', '10s', '-1', '11', '2.5', 'NaN', 'Infinity', 'ten', '1,5']) assert.deepEqual(read(bad, { min: 0, max: 10, whole: true }), [undefined, `X=${bad} is not a whole number from 0 to 10`]);
  assert.deepEqual(read('x', { min: 0, max: 1 }), [undefined, 'X=x is not a number from 0 to 1']);
  assert.deepEqual(read('15s', { min: 100, max: 1000, whole: true, unit: 'ms' }), [undefined, 'X=15s is not a whole number of ms from 100 to 1000']);
  for (const huge of ['Infinity', '1e300']) assert.deepEqual(read(huge, { min: 1, max: 1_000_000, whole: true, unit: 'MB' }), [undefined, `X=${huge} is not a whole number of MB from 1 to 1000000`]);
});
