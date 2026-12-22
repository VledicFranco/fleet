// When a schedule is due, through the changes of a zone's clock. CET and EST5EDT are zones by rule, of no place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueBetween, shown } from './when.ts';
import { at } from './bench.testkit.ts';

const iso = (s: Parameters<typeof dueBetween>[0], zone: string, from: string, to: string) => dueBetween(s, zone, at(from), at(to)).map((t) => new Date(t).toISOString().slice(0, 16));

test('E-3 AC-1: every day at nine stays nine on the owner\'s clock when summer time begins and ends', () => {
  assert.deepEqual(iso({ time: '09:00' }, 'CET', '2027-03-27T00:00Z', '2027-03-29T00:00Z'), ['2027-03-27T08:00', '2027-03-28T07:00']);
  assert.deepEqual(iso({ time: '09:00' }, 'CET', '2027-10-30T00:00Z', '2027-11-01T00:00Z'), ['2027-10-30T07:00', '2027-10-31T08:00']);
  assert.deepEqual(iso({ time: '09:00' }, 'EST5EDT', '2027-03-13T00:00Z', '2027-03-15T00:00Z'), ['2027-03-13T14:00', '2027-03-14T13:00']);
});

test('E-3 AC-1: a time the clock skips comes once, as much later as it jumped; one it shows twice comes once, the first time', () => {
  // 02:00 becomes 03:00 on 28 March 2027 at 01:00Z, so 02:30 is what then is 03:30.
  assert.deepEqual(iso({ time: '02:30' }, 'CET', '2027-03-27T12:00Z', '2027-03-29T12:00Z'), ['2027-03-28T01:30', '2027-03-29T00:30']);
  assert.equal(shown(at('2027-03-28T01:30Z'), 'CET'), '2027-03-28 03:30');
  // 03:00 becomes 02:00 on 31 October 2027 at 01:00Z, so 02:30 is at 00:30Z and again at 01:30Z.
  assert.deepEqual(iso({ time: '02:30' }, 'CET', '2027-10-30T12:00Z', '2027-10-31T12:00Z'), ['2027-10-31T00:30']);
  assert.deepEqual(iso({ time: '02:30', date: '2027-10-31' }, 'CET', '2027-10-31T00:30Z', '2027-10-31T12:00Z'), [], 'the second one is not another');
});

test('weekdays and dates are the owner\'s, not UTC\'s; the start is left out and the end is in', () => {
  // Monday 00:30 in CET is still Sunday in UTC.
  assert.deepEqual(iso({ time: '00:30', weekdays: ['mon'] }, 'CET', '2027-01-01T00:00Z', '2027-01-12T00:00Z'), ['2027-01-03T23:30', '2027-01-10T23:30']);
  assert.deepEqual(iso({ time: '00:30', date: '2027-01-04' }, 'CET', '2027-01-01T00:00Z', '2028-01-01T00:00Z'), ['2027-01-03T23:30']);
  assert.deepEqual(iso({ time: '09:00' }, 'Etc/UTC', '2027-01-01T09:00Z', '2027-01-02T09:00Z'), ['2027-01-02T09:00']);
});
