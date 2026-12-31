// Who stands at the foot of what Claude writes follows it, and who does not has «New» as soon as something new is below (UX.md, «A session's page is a conversation»).
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { cloneElement } from 'react';
import { draw, newPage, wait, type Drawn } from '../page.testkit.ts';
import { answer, box, did, goes, laid, long, of, scrolled, scrolls, stands, writing } from './chat.testkit.ts';
import type { Turn } from './turns.ts';

beforeEach(() => newPage());

const steps: Turn = { ...did, id: 9 }, says = (lines: number, more: object = {}): Turn => ({ kind: 'says', id: 10.001, at: '', text: writing('it begins', lines), live: true, ...more });
const at = (...turns: Turn[]) => of([long(8), steps, ...turns]);
/** At the foot of what is written, in a view of 100. */
async function foot(): Promise<Drawn> {
  const p = await draw(at(says(12)));
  await p.lay('chat', scrolls(100));
  await wait(1000);
  await goes(p, box(p).scrollHeight - 100);
  return p;
}
const end = (p: Drawn) => box(p).scrollHeight - box(p).clientHeight - box(p).scrollTop;
const grows = async (p: Drawn, ...turns: Turn[]) => { await p.show(at(...turns)); await laid(p); };
/** Another view over it for a moment, and nothing else. */
const glances = async (p: Drawn, ...turns: Turn[]) => { for (const drawn of [false, true]) await p.show(cloneElement(at(...turns), { drawn })); };
/** A press on it: what it is on says whether it opens anything. */
const press = (p: Drawn, on: unknown) => p.fire('chat', 'onClick', { target: on });
const summary = (p: Drawn) => (p.node('chat-steps') as { children: unknown[] }).children[0], paragraph = (p: Drawn) => box(p).all().find((n) => n.textContent === 'line 11');

test('a tap on plain words does not end the following', async () => {
  const p = await foot();
  await press(p, paragraph(p));
  await grows(p, says(20));
  assert.deepEqual([end(p), p.text('chat-new')], [0, null]);
  await grows(p, says(28));
  assert.deepEqual([end(p), p.text('chat-new')], [0, null]);
  await p.close();
});

test('a row they open at the foot is read from its beginning: nothing of that is new, and what Claude writes on is, as soon as it is there; «New» leads to its end, where they follow again', async () => {
  const p = await foot(), top = box(p).scrollTop;
  await press(p, summary(p));
  await p.lay('chat-steps', { clientHeight: 400 });
  assert.deepEqual([box(p).scrollTop, p.text('chat-new')], [top, null], 'the row alone');
  await glances(p, says(12));
  assert.deepEqual([box(p).scrollTop, p.text('chat-new')], [top, null], 'after a look away');
  await grows(p, says(13));
  assert.deepEqual([box(p).scrollTop, p.text('chat-new') !== null], [top, true]);
  await glances(p, says(13));
  assert.deepEqual([box(p).scrollTop, p.text('chat-new') !== null], [top, true], 'after another');
  await p.tap('chat-new');
  await scrolled(p);
  await wait(1000);
  assert.deepEqual([end(p), p.text('chat-new')], [0, null]);
  await grows(p, says(20));
  assert.deepEqual([end(p), p.text('chat-new')], [0, null]);
  await p.close();
});

test('a row they opened is closed again and nothing is under the view any more: nothing is new, and they follow again', async () => {
  // At the foot of a long conversation; and in a short one that was all in sight, and has more under the view by the time.
  for (const [high, first, more] of [[100, 12, 12], [1400, 1, 6]] as const) {
    const p = await draw(at(says(first)));
    await p.lay('chat', scrolls(high));
    await p.lay('chat-steps', { clientHeight: 20 });
    await wait(1000);
    await goes(p, box(p).scrollHeight - high);
    await press(p, summary(p));
    await p.lay('chat-steps', { clientHeight: 900 });
    if (more > first) await grows(p, says(more));
    assert.deepEqual([end(p) > 0, p.text('chat-new') !== null], [true, more > first], `${high}: open`);
    await press(p, summary(p));
    await p.lay('chat-steps', { clientHeight: 20 });
    assert.deepEqual([end(p), p.text('chat-new')], [0, null], `${high}: closed`);
    await grows(p, says(40));
    assert.deepEqual([end(p), p.text('chat-new')], [0, null], `${high}: followed`);
    await p.close();
  }
});

test('a row they opened is closed again, and what is new came in above: nothing is under the view, and «New» still leads up to it', async () => {
  const p = await draw(at(says(12)));
  await p.lay('chat', scrolls(100));
  await p.lay('chat-steps', { clientHeight: 20 });
  await wait(1000);
  await goes(p, box(p).scrollHeight - 100);
  await press(p, summary(p));
  await p.lay('chat-steps', { clientHeight: 900 });
  // A sentence from before the row comes only now.
  await p.show(of([long(8), { ...answer(8.5) }, steps, says(12)]));
  await laid(p);
  assert.deepEqual([end(p) > 0, p.text('chat-new') !== null], [true, true], 'open');
  await press(p, summary(p));
  await p.lay('chat-steps', { clientHeight: 20 });
  assert.deepEqual([end(p), p.text('chat-new') !== null], [0, true], 'closed');
  await p.tap('chat-new');
  assert.ok(stands(p, 'answer 8.5') >= 0 && stands(p, 'answer 8.5') < 60, String(stands(p, 'answer 8.5')));
  await p.close();
});

test('who went part-way up in what is written stays, and has «New» as soon as more of it is there; at its first line too, where «New» led them', async () => {
  const p = await foot(), top = box(p).scrollTop - 200;
  await goes(p, top);
  assert.equal(p.text('chat-new'), null, 'nothing came yet');
  await grows(p, says(13));
  assert.deepEqual([box(p).scrollTop, p.text('chat-new') !== null], [top, true]);
  await p.tap('chat-new');
  assert.equal(end(p), 0);
  await p.close();

  const q = await draw(at());
  await q.lay('chat', scrolls(100));
  await wait(1000);
  await goes(q, 0);
  await grows(q, says(12));
  await q.tap('chat-new');
  await scrolled(q);
  await wait(1000);
  const first = stands(q, 'it begins');
  assert.ok(first >= 0 && first < 100, 'at its first line');
  assert.equal(q.text('chat-new'), null);
  await grows(q, says(20));
  assert.deepEqual([stands(q, 'it begins'), q.text('chat-new') !== null], [first, true]);
  await q.close();
});

test('who reads further up has «New» to the first line of what is written, however much of it comes; and what grows in sight is not new', async () => {
  const p = await draw(at());
  await p.lay('chat', scrolls(100));
  await wait(1000);
  await goes(p, 0);
  await grows(p, says(1));
  await grows(p, says(20));
  await p.tap('chat-new');
  assert.ok(stands(p, 'it begins') >= 0 && stands(p, 'it begins') < 100, String(stands(p, 'it begins')));
  await p.close();
  const q = await draw(of([answer(8), says(1)]));
  await q.lay('chat', scrolls(1000));
  await wait(1000);
  await press(q, { closest: () => ({}) });
  await q.show(of([answer(8), says(3)]));
  await laid(q);
  assert.equal(q.text('chat-new'), null);
  await q.close();
});

test('who saw it begin and went up past its first line has «New» to that line, as more of it comes and as it is done', async () => {
  for (const next of [says(20), { kind: 'answer', id: 10.001, at: '', text: writing('it begins', 20), cut: false } as Turn]) {
    const p = await foot();
    await goes(p, 0);
    assert.ok(stands(p, 'it begins') > 100, 'its first line is under the view');
    await grows(p, next);
    assert.deepEqual([box(p).scrollTop, p.text('chat-new') !== null], [0, true]);
    await p.tap('chat-new');
    assert.ok(stands(p, 'it begins') >= 0 && stands(p, 'it begins') < 100, `${next.kind}: ${stands(p, 'it begins')}`);
    await p.close();
  }
});

test('an answer longer than what is shown while it is written: as all of it comes they stay where they read on, and «New» leads to its end, whether it comes with the end of the turn, a moment after it, or with what says that Claude is at nothing now', async () => {
  // Longer than what an event keeps of an answer, so that the page still shows what it saw being written.
  const shown = `${'x'.repeat(4100)}\n\n${writing('it begins', 12)}`, all = (rest: number) => `${shown}\n\n${writing('it goes on', rest)}`;
  const done = (text: string, cut: boolean): Turn => ({ kind: 'answer', id: 10.001, at: '', text, cut });
  const busy = { state: 'busy' }, idle = {}, page = (t: Turn, over: object) => of([long(8), steps, t], true, 'loaded', over);
  /** What is left of it is long, or, whole at once, so little that its end is near where they stand: that is no reason to take them there. */
  const long24 = all(24), short = all(1), later = (whole: string) => [busy, idle].map((over) => ({ whole, then: [page(done(shown, true), busy), page(done(whole, false), over)] }));
  const ways = [...[long24, short].map((whole) => ({ whole, then: [page(done(whole, false), busy)] })), ...later(long24)];
  for (const { whole, then } of ways) for (const slow of [false, true]) {
    const p = await draw(page(says(1), busy));
    await p.lay('chat', scrolls(100));
    await wait(1000);
    await goes(p, box(p).scrollHeight - 100);
    await p.show(page(says(0, { text: shown, cut: true }), busy));
    await laid(p);
    assert.equal(end(p), 0, 'they followed it to where it stops');
    const top = box(p).scrollTop;
    // (As the turn ends the page goes to where they are, for a moment.)
    for (const t of then) { await p.show(t); await laid(p); if (slow) await wait(1000); }
    assert.deepEqual([box(p).scrollTop, p.text('chat-new') !== null], [top, true]);
    // Another view over it for a moment, and nothing else: as before.
    for (const drawn of [false, true]) await p.show(cloneElement(then.at(-1)!, { drawn }));
    assert.deepEqual([box(p).scrollTop, p.text('chat-new') !== null], [top, true], 'after a look away');
    for (const drawn of [false, true]) await p.show(of([long(8), steps, done(whole, false), { ...did, id: 11 }], drawn));
    assert.deepEqual([box(p).scrollTop, p.text('chat-new') !== null], [top, true], 'after one in which Claude went on');
    await p.tap('chat-new');
    await scrolled(p);
    assert.deepEqual([end(p), p.text('chat-new')], [0, null]);
    await p.close();
  }
});

test('more of what is written comes in one drawing with another word on what Claude is at: who is part-way up has «New» all the same', async () => {
  const p = await draw(of([long(8), says(12)])), idle = (lines: number) => of([long(8), says(lines)]);
  await p.lay('chat', scrolls(100));
  await wait(1000);
  await goes(p, box(p).scrollHeight - 300);
  const top = box(p).scrollTop;
  await p.show(of([long(8), says(12)], true, 'loaded', { state: 'busy' }));
  await laid(p);
  assert.equal(p.text('chat-new'), null, 'what it is at is no news');
  await p.show(idle(20));
  await laid(p);
  assert.deepEqual([box(p).scrollTop, p.text('chat-new') !== null], [top, true]);
  await p.close();
});
