// How long a page is looked at, and how the measure reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_MS, lastWeeks, Looked, lookedText } from './looked.ts';

const s = 1000;

test('looking starts when the page is in view and ends when it is hidden', () => {
  const l = new Looked();
  l.touch(0);
  assert.equal(l.due(10 * s), null, 'a page not in view is not looked at');
  l.show(10 * s);
  assert.deepEqual(l.due(15 * s), { seconds: 5, to: 15 * s });
  l.hide();
  assert.equal(l.due(60 * s), null);
  l.show(100 * s);
  assert.deepEqual(l.due(101 * s), { seconds: 1, to: 101 * s }, 'the time away is not counted');
});

test('what the hub took is not sent again; what it missed goes with the next report', () => {
  const l = new Looked();
  l.show(0);
  l.sent(l.due(30 * s)!.to);
  assert.equal(l.due(60 * s)!.seconds, 30);
  assert.equal(l.due(90 * s)!.seconds, 60, 'the report at 60 s never arrived');
  l.hide();
  l.sent(90 * s);
  assert.equal(l.due(100 * s), null, 'an answer that comes after the page was hidden starts nothing');
});

test('nobody there: it stops two minutes after the last sign, and a new sign starts again from then', () => {
  const l = new Looked();
  l.show(0);
  l.touch(10 * s);
  const end = 10 * s + IDLE_MS;
  assert.deepEqual(l.due(9 * 3600 * s), { seconds: end / s, to: end }, 'a computer asleep for hours adds none of them');
  l.sent(end);
  assert.equal(l.due(10 * 3600 * s), null);
  l.touch(11 * 3600 * s);
  assert.equal(l.due(11 * 3600 * s + 5 * s)!.seconds, 5);
});

test('time in words', () => {
  assert.deepEqual([0, 10, 60, 59 * 60, 60 * 60, 190 * 60].map(lookedText), ['0 min', 'under 1 min', '1 min', '59 min', '1 h 0 min', '3 h 10 min']);
});

test('the weeks shown: this one and the last always, gaps as no data, nothing before the first one counted', () => {
  const w = (week: string) => ({ week, since: week, seconds: 60, cards: 1, acts: 2 });
  const shown = (weeks: string[], n = 8) => lastWeeks({ thisWeek: '2026-03-30', weeks: weeks.map(w) }, n).map((r) => [r.week, r.data !== null]);
  assert.deepEqual(shown([]), [['2026-03-30', false], ['2026-03-23', false]]);
  assert.deepEqual(shown(['2026-03-30']), [['2026-03-30', true], ['2026-03-23', false]]);
  assert.deepEqual(shown(['2026-03-30', '2026-03-09']), [['2026-03-30', true], ['2026-03-23', false], ['2026-03-16', false], ['2026-03-09', true]]);
  assert.equal(shown(['2026-03-30', '2025-06-02']).length, 8);
});
