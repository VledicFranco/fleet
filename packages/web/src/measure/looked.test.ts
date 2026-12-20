// How long a page is looked at, and how the measure reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_MS, lastWeeks, Looked, lookedText } from './looked.ts';

const s = 1000;

const seconds = (l: Looked, now: number): number => l.due(now)?.seconds ?? 0;

test('looking starts when the page is in view and ends when it is hidden', () => {
  const l = new Looked();
  l.touch(0);
  assert.equal(l.due(10 * s), null, 'a page not in view is not looked at');
  l.show(10 * s);
  assert.equal(seconds(l, 15 * s), 5);
  l.hide(20 * s);
  l.hide(25 * s); // closed after it was hidden
  assert.equal(seconds(l, 60 * s), 10);
  l.show(100 * s);
  assert.equal(seconds(l, 101 * s), 11, 'the time away is not counted');
});

test('what the hub took is not sent again; what it missed goes with the next report, also once the page was hidden', () => {
  const l = new Looked();
  l.show(0);
  const first = l.due(30 * s)!;
  l.sent(first.upTo);
  assert.equal(seconds(l, 60 * s), 30);
  const late = l.due(90 * s)!;
  assert.equal(late.seconds, 60, 'the report at 60 s never arrived');
  l.hide(100 * s);
  l.sent(late.upTo);
  l.sent(first.upTo); // answers out of order
  assert.equal(seconds(l, 200 * s), 10, 'nor did the one as it was hidden');
  l.show(300 * s);
  assert.equal(seconds(l, 305 * s), 15);
});

test('nobody there: it stops two minutes after the last sign, and a new sign starts again from then', () => {
  const l = new Looked();
  l.show(0);
  l.touch(10 * s);
  assert.equal(seconds(l, 9 * 3600 * s), 10 + IDLE_MS / s, 'a computer asleep for hours adds none of them');
  l.sent(l.due(9 * 3600 * s)!.upTo);
  assert.equal(l.due(10 * 3600 * s), null);
  l.touch(11 * 3600 * s);
  assert.equal(seconds(l, 11 * 3600 * s + 5 * s), 5);
});

test('a sign just past the two minutes loses nothing of the stretch before it', () => {
  const l = new Looked();
  l.show(0);
  for (let t = 125; t <= 500; t += 125) l.touch(t * s);
  assert.equal(seconds(l, 505 * s), 4 * 120 + 5);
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
