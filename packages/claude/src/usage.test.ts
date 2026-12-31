// Which of two readings of an account's usage is the newer one (ADR-047): a status line repeats what its session was told last, also hours later.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Usage } from '@fleet/protocol';
import { mergeUsage, usageFromStatusline } from './index.ts';

const at = (hour: number) => new Date(Date.UTC(2026, 0, 5, 0, hour * 60)), iso = (hour: number) => at(hour).toISOString();
/** What a status line drawn at `hour` says: five hours that end at `ends`, a week that ends at `week`. */
const line = (hour: number, sessionPct: number, ends: number, weekPct: number, week = 60) =>
  usageFromStatusline({ rate_limits: { five_hour: { used_percentage: sessionPct, resets_at: at(ends).getTime() / 1000 }, seven_day: { used_percentage: weekPct, resets_at: at(week).getTime() / 1000 } } }, at(hour))!;

test('AUTO-USAGE: a status line drawn again by a session at rest puts nothing older over what was read since, and never makes it look read just now', () => {
  const checked: Usage = { observedAt: iso(9), source: 'probe', weekPct: 41, weekResetsText: 'Jan 7', sessionPct: 30, sessionResetsText: '1pm' };
  const same = (u: Usage, why: string) => assert.equal(mergeUsage(checked, u), checked, why);
  same(line(10, 90, 8, 41), 'its five hours are over: all it says is from before');
  same(line(10, 12, 13, 41), 'more of these five hours was used already');
  same(line(10, 30, 13, 38), 'and of this week');
  const known = mergeUsage(checked, line(10, 30, 13, 40.4));
  assert.deepEqual([known.observedAt, known.source, known.weekPct, known.sessionResetsAt, known.weekResetsAt], [iso(9), 'probe', 41, iso(13), iso(60)], 'nothing new but when each ends: as old as it was');
  const again = mergeUsage(known, line(11, 29, 13, 41));
  assert.deepEqual([again.observedAt, again.sessionPct, mergeUsage(again, line(12, 28.5, 13, 41)) === again], [iso(9), 30, true], 'a point is how the panel rounds, once and not again and again');
});

test('AUTO-USAGE: a status line that tells more is the newer one, and so is one of the next window; a check of /usage is always', () => {
  const known = mergeUsage(null, line(9, 30, 13, 41)), told = (u: Usage) => { const m = mergeUsage(known, u); return [m.observedAt, m.source, m.sessionPct, m.weekPct]; };
  assert.deepEqual(told(line(10, 34, 13, 42)), [iso(10), 'statusline', 34, 42]);
  assert.deepEqual(told(line(14, 2, 18.5, 41)), [iso(14), 'statusline', 2, 41], 'the next five hours');
  assert.deepEqual(told({ observedAt: iso(10), source: 'probe', weekPct: 5, sessionPct: 1 }), [iso(10), 'probe', 1, 5], 'a plan was changed, or a limit was given back');
  const before: Usage = { observedAt: iso(7), source: 'probe', weekPct: 41, sessionPct: 97 };
  assert.equal(mergeUsage(before, line(9, 3, 13, 41)).sessionPct, 3, 'the panel told no end: read before these five hours began');
});
