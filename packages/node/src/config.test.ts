// What the environment makes of a daemon where nothing is set, which no other test runs: the browser suite and the tests here set their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configFrom } from './config.ts';

test('AUTO-USAGE: a node told nothing reads each account\'s usage every quarter of an hour; `0` alone turns that off, and what makes no sense changes nothing', () => {
  const every = (raw?: string) => { const { settings, problems } = configFrom({ FLEET_USAGE_CHECK_MS: raw }); return [settings.usageCheckMs, problems.length]; };
  assert.deepEqual(configFrom({}).problems, []);
  assert.deepEqual([every(), every('0'), every(' 0 '), every('60000')], [[900_000, 0], [0, 0], [0, 0], [60_000, 0]]);
  assert.deepEqual([every('15'), every('15m'), every('-1'), every('0.5')], Array(4).fill([900_000, 1]));
});
