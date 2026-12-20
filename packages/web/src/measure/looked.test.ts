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
  assert.equal(l.hide(20 * s)?.seconds, 10);
  assert.equal(l.hide(25 * s), null, 'closed after it was hidden');
  l.show(100 * s);
  assert.equal(l.due(101 * s)?.seconds, 1, 'the time away is not counted');
});

test('what the hub took is not sent again; what it missed goes with the next report, but not once the stretch is over', () => {
  const l = new Looked();
  l.show(0);
  l.sent(l.due(30 * s)!.to);
  assert.equal(l.due(60 * s)?.seconds, 30);
  assert.equal(l.due(90 * s)?.seconds, 60, 'the report at 60 s never arrived');
  const last = l.hide(100 * s)!;
  assert.equal(last.seconds, 70);
  l.show(600 * s);
  assert.equal(l.due(605 * s)?.seconds, 5, 'the last one is not repeated: perhaps only its answer was lost');
  l.sent(last.to);
  assert.equal(l.due(605 * s)?.seconds, 5, 'its answer, late, takes nothing away');
});

test('nobody there: it stops two minutes after the last sign, and a new sign starts again from then', () => {
  const l = new Looked();
  l.show(0);
  l.touch(10 * s);
  assert.equal(l.due(9 * 3600 * s)?.seconds, 10 + IDLE_MS / s, 'a computer asleep for hours adds none of them');
  assert.equal(l.due(9 * 3600 * s + 30 * s), null, 'and says it once');
  l.touch(11 * 3600 * s);
  assert.equal(l.due(11 * 3600 * s + 5 * s)?.seconds, 5);
});

test('a sign just past the two minutes hands over the stretch before it', () => {
  const l = new Looked();
  l.show(0);
  let sum = 0;
  for (let t = 125; t <= 500; t += 125) sum += l.touch(t * s)!.seconds;
  assert.equal(sum + l.hide(505 * s)!.seconds, 4 * 120 + 5);
});

test('the clock set back while the page is open: counting goes on from the next sign', () => {
  const l = new Looked();
  l.show(10_000 * s);
  l.sent(l.due(10_030 * s)!.to);
  assert.equal(l.due(5000 * s), null);
  l.touch(5001 * s);
  assert.equal(l.due(5011 * s)?.seconds, 10);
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
