// What the page draws a day from: the guard on the card's data, which blocks stand side by side, and the hours of a day the
// clocks move on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dayFace, hours, placed, type DayBlock } from './day.ts';
import { addDays, instantOf } from './zone.ts';

const block = (id: string, start: string, end: string): DayBlock => ({
  id, title: id, start: `2026-12-19T${start}:00.000Z`, end: `2026-12-19T${end}:00.000Z`, by: [0],
});
const ms = (t: string) => Date.parse(`2026-12-19T${t}:00Z`);

test('only a whole day is drawn; any other shape is nobody\'s', () => {
  const face = {
    accounts: [{ id: 'a', title: 'Job', known: true }], blocks: [block('x', '09:00', '10:00')],
    banners: [{ id: 'b', from: '2026-12-19', to: '2026-12-19', title: 'B', by: [0] }], later: [],
  };
  assert.deepEqual(dayFace(face), face);
  for (const bad of [
    null, undefined, 7, [], {}, { ...face, accounts: 'x' }, { ...face, accounts: [{ title: 'Job', known: true }] },
    { ...face, blocks: [{ ...face.blocks[0], start: 'soon' }] }, { ...face, blocks: [{ ...face.blocks[0], by: [] }] }, { ...face, later: [null] },
    { ...face, banners: [{}] },
  ]) assert.equal(dayFace(bad), null, JSON.stringify(bad));
});

test('what overlaps stands side by side, and what comes after has the whole width again', () => {
  const p = placed(
    [block('c', '12:00', '13:00'), block('a', '09:00', '11:00'), block('b', '10:00', '10:30'), block('d', '10:30', '11:30')], ms('08:00'), ms('18:00')
  );
  assert.deepEqual(p.map((x) => [x.block.id, x.lane, x.of]), [['a', 0, 2], ['b', 1, 2], ['d', 1, 2], ['c', 0, 1]]);
});

test('a short one gets room to be read, and one that runs past the edge is cut there', () => {
  const [a, b] = placed([block('call', '09:00', '09:05'), block('next', '09:10', '09:40')], ms('08:00'), ms('18:00'));
  assert.equal(a.to - a.from, 20 * 60_000);
  assert.deepEqual([a.of, b.lane], [2, 1], 'the room it takes is taken');
  const [cut] = placed([block('long', '07:00', '23:00')], ms('08:00'), ms('18:00'));
  assert.deepEqual([cut.from, cut.to], [ms('08:00'), ms('18:00')]);
  assert.deepEqual(placed([block('before', '06:00', '08:00'), block('after', '18:00', '19:00')], ms('08:00'), ms('18:00')), []);
  assert.equal(placed([block('reminder', '09:00', '09:00')], ms('08:00'), ms('18:00')).length, 1);
});

test('a day of 23 or 25 hours has as many hours', () => {
  const count = (day: string, zone: string) => {
    const from = instantOf(day, 0, zone), to = instantOf(addDays(day, 1), 0, zone);
    return hours(from, from, to).length - 1;
  };
  assert.deepEqual([count('2026-03-29', 'CET'), count('2026-10-25', 'CET'), count('2026-11-01', 'EST5EDT'), count('2026-12-19', 'CET')], [23, 25, 25, 24]);
  assert.deepEqual(hours(ms('00:00'), ms('09:20'), ms('12:00')), [ms('10:00'), ms('11:00'), ms('12:00')]);
});
