// Days and clock times where they are hard: the two days a year the clocks move, in two zones that move on different days,
// and the zones at the ends of the world. CET and EST5EDT are rules with summer time that name no place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dayOf, instantFrom, instantOf, localIso, weekday } from './zone.ts';

const at = (iso: string) => Date.parse(iso);
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const HOUR = 3_600_000;

test('a day is the one on the owner\'s wall, not UTC\'s', () => {
  assert.equal(dayOf(at('2026-12-19T23:30:00Z'), 'CET'), '2026-12-20');
  assert.equal(dayOf(at('2026-12-19T03:30:00Z'), 'EST5EDT'), '2026-12-18');
  assert.equal(dayOf(at('2026-12-19T10:30:00Z'), 'Etc/GMT-14'), '2026-12-20');
  assert.equal(dayOf(at('2026-12-19T11:30:00Z'), 'Etc/GMT+12'), '2026-12-18');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(weekday('2026-12-19'), 'sat');
});

test('the days the clocks move last 23 and 25 hours, each zone on its own date', () => {
  const length = (day: string, zone: string) => (instantOf(addDays(day, 1), 0, zone) - instantOf(day, 0, zone)) / HOUR;
  assert.deepEqual(['2026-03-29', '2026-10-25', '2026-10-26'].map((d) => length(d, 'CET')), [23, 25, 24]);
  assert.deepEqual(['2026-03-08', '2026-11-01', '2026-03-29'].map((d) => length(d, 'EST5EDT')), [23, 25, 24]);
});

test('a clock time that comes twice is the first, and one that never comes is as long after the jump as it was past it', () => {
  assert.equal(iso(instantOf('2026-10-25', 150, 'CET')), '2026-10-25T00:30:00.000Z');
  assert.equal(iso(instantOf('2026-03-29', 150, 'CET')), '2026-03-29T01:30:00.000Z');
  assert.equal(localIso(instantOf('2026-03-29', 150, 'CET'), 'CET'), '2026-03-29T03:30:00+02:00');
  assert.equal(iso(instantOf('2026-11-01', 90, 'EST5EDT')), '2026-11-01T05:30:00.000Z');
  assert.equal(iso(instantOf('2026-03-29', 9 * 60, 'CET')), '2026-03-29T07:00:00.000Z', 'nine in the morning is nine, also that day');
});

test('a time reads with its own offset, or as a clock of the zone beside it, and else not at all', () => {
  assert.equal(iso(instantFrom('2026-12-19T10:00:00+01:00', 'EST5EDT')), '2026-12-19T09:00:00.000Z');
  assert.equal(iso(instantFrom('2026-12-19T10:00:00Z', undefined)), '2026-12-19T10:00:00.000Z');
  assert.equal(iso(instantFrom('2026-07-01T10:00:00', 'CET')), '2026-07-01T08:00:00.000Z');
  for (
    const [t, z] of [
      ['2026-07-01T10:00:00', undefined], ['2026-07-01T10:00:00', 'No such zone'], ['2026-07-01', 'CET'], ['soon', 'CET'], ['2026-13-45T10:00:00Z', 'CET'],
    ] as const
  ) assert.equal(instantFrom(t, z), null, t);
});

test('an instant is written with the owner\'s own offset, half hours too', () => {
  assert.equal(localIso(at('2026-12-19T10:00:00Z'), 'Etc/UTC'), '2026-12-19T10:00:00+00:00');
  assert.equal(localIso(at('2026-12-19T10:00:00Z'), 'EST5EDT'), '2026-12-19T05:00:00-05:00');
  assert.equal(localIso(at('2026-12-19T10:00:00Z'), '+05:30'), '2026-12-19T15:30:00+05:30');
});
