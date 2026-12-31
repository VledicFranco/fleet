// When an account has only enough left for what cannot wait.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo } from '@fleet/protocol';
import { runsLow } from './index.ts';

const NOW = 10 * 3_600_000;

test('ADR-038 (7): her account runs low from 80 % of its five hours or 90 % of its week, for as long as that window lasts; what is not known holds nothing back', () => {
  const iso = (ms: number) => new Date(ms).toISOString(), H = 3_600_000;
  const low = (sessionPct: number | null, weekPct: number | null, more: object = {}) => runsLow({ status: 'ready', usage: { sessionPct, weekPct, observedAt: iso(NOW - H), source: 'statusline', ...more } } as unknown as AccountInfo, NOW);
  assert.deepEqual([low(79, 89), low(80, 0), low(0, 90), low(null, null), runsLow(undefined, NOW)], [false, true, true, false, false]);
  assert.deepEqual([low(85, 0, { sessionResetsAt: iso(NOW + 1) }), low(85, 0, { sessionResetsAt: iso(NOW) }), low(85, 0, { observedAt: iso(NOW - 5 * H) })], [true, false, false], 'its window is over: nobody read it since, and while she is told nothing nobody would');
});
