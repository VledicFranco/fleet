// When an account's usage page may be asked again once it was told to wait (schedule.ts, USAGE-PANEL 2). The rest of those rules: accounts.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextTime } from '@fleet/claude';
import type { AccountInfo } from '@fleet/protocol';
import { dueForCheck, MOST_WAIT_MS, nextCheck, stillToldToWait, USAGE_CHECK_MS, type Checked } from './index.ts';

const acc = (over: Partial<AccountInfo> = {}) => ({ id: 'a', nodeId: 'n', name: 'main', configDir: '/c', status: 'ready', usage: null, ...over }) as AccountInfo;
const at = new Date(2026, 11, 30, 23, 50).getTime(), MIN = 60_000;
const told = (until: number, over: Partial<Checked> = {}): Checked => ({ at, failed: 1, login: null, told: { until, why: 'It is told to wait' }, ...over });

test('USAGE-PANEL 2: told at 11:50pm to wait until 12:20am, it is asked again the next day once that minute is over, and by nobody before', () => {
  const until = nextTime('12:20am', at)!, last = told(until), next = nextCheck(acc(), last, USAGE_CHECK_MS, at + MIN)!;
  assert.deepEqual([new Date(next).getDate(), new Date(next).getHours(), new Date(next).getMinutes()], [31, 0, 21]);
  for (const [now, due] of [[until - 1, []], [until, ['a']]] as const) assert.deepEqual(dueForCheck([acc()], new Map([['a', last]]), USAGE_CHECK_MS, now), due);
  assert.deepEqual([stillToldToWait(acc(), last, until - 1), stillToldToWait(acc(), last, until)], ['It is told to wait', null]);
});

test('USAGE-PANEL 2: a time that comes sooner than the next check brings no check forward, and how often it failed before puts none off', () => {
  assert.equal(nextCheck(acc(), told(at + 2 * MIN), USAGE_CHECK_MS, at + MIN), at + USAGE_CHECK_MS);
  assert.equal(nextCheck(acc(), told(at + 40 * MIN, { failed: 9 }), USAGE_CHECK_MS, at + MIN), at + 40 * MIN);
  assert.equal(nextCheck(acc(), told(at + MOST_WAIT_MS), USAGE_CHECK_MS, at + MIN), at + 60 * MIN);
});

test('USAGE-PANEL 2: what one login was told holds for no other, nor once the clock was set back', () => {
  const last = told(at + 40 * MIN), other = acc({ email: 'b@example.com' });
  assert.deepEqual([nextCheck(other, last, USAGE_CHECK_MS, at + MIN), stillToldToWait(other, last, at + MIN)], [0, null]);
  assert.deepEqual([nextCheck(acc(), last, USAGE_CHECK_MS, at - MIN), stillToldToWait(acc(), last, at - MIN)], [0, null]);
  assert.deepEqual([stillToldToWait(acc(), undefined, at), stillToldToWait(acc(), { at, failed: 1, login: null }, at)], [null, null]);
});
