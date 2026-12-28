// While a session's browser stands in its place its conversation is not drawn (browser/browser.css): drawn again, the line that was read stands where it stood, also
// when more came in above it meanwhile. Lysica's, folded to her line: lysica/folded.test.ts. And what hers does for replies the owner has yet to read (lysica/unread.test.ts) a worker's does not.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { draw, newPage, wait, type Drawn } from '../page.testkit.ts';
import { Chat } from './Chat.tsx';
import { session } from './lost.testkit.ts';
import type { Talk } from './Chat.tsx';
import type { Turn } from './turns.ts';

const answer = (id: number): Turn => ({ kind: 'answer', id, at: '', text: `answer ${id}`, cut: false });
const did: Turn = { kind: 'steps', id: 50, at: '', steps: [{ id: 50, tool: 'Read', label: 'Read a file', given: '', detail: '', state: 'over' }], failed: [], denied: [], before: [] };
const view = (more: number[], drawn: boolean) => createElement(Chat, {
  s: session(), online: true, drawn, onAsked: () => undefined,
  talk: { turns: [...[10, 20, 30, 40, 60, 61, 62, ...more].map(answer), did].sort((a, b) => a.id - b.id), load: 'loaded', more: false, again: () => undefined },
});
/** A worker's conversation whose place is measured: each line of it is as high as what is in it, the view `high`. */
const of = (turns: Turn[], drawn: boolean, load: Talk['load'] = 'loaded') => createElement(Chat, { s: session(), online: true, drawn, onAsked: () => undefined, talk: { turns, load, more: false, again: () => undefined } });
interface Box { scrollTop: number; scrollHeight: number; all(): { textContent: string; offsetTop: number }[] }
const box = (p: Drawn) => p.node('chat') as Box;
/** How far down the view the line stands that says this alone. */
const stands = (p: Drawn, words: string) => box(p).all().find((n) => n.textContent === words)!.offsetTop - p.down('chat') - box(p).scrollTop;
const scrolls = (high: number) => ({ clientHeight: high, scrollTo(this: { scrollTop: number }, o: { top: number }) { this.scrollTop = o.top; } }) as never;
beforeEach(() => newPage());

test('more comes in above while the browser covers the conversation: uncovered, the line that was read stands where it stood', async () => {
  let top = 0;
  const p = await draw(view([], true));
  await p.lay('chat', { clientHeight: 400, scrollHeight: 5000, scrollTo(this: { scrollTop: number }, o: { top: number }) { top = this.scrollTop = o.top; } } as never);
  await wait(1000);
  top = p.down('chat-steps') - p.down('chat') - 5;
  await p.lay('chat', { scrollTop: top }, false);
  await p.fire('chat', 'onScroll');
  const stands = () => p.down('chat-steps') - p.down('chat') - top;
  assert.equal(stands(), 5);
  await p.show(view([], false));
  await p.show(view([45, 46, 47], false));
  assert.notEqual(stands(), 5, 'nothing is moved while it is not drawn');
  await p.show(view([45, 46, 47], true));
  assert.equal(stands(), 5, 'three answers more above it');
  await p.close();
});

test('it follows its end: what came under its newest answer while the browser covered it is in sight as it is uncovered, whether they had touched the conversation or not', async () => {
  for (const touched of [false, true]) {
    const p = await draw(of([answer(10), answer(20)], true)), end = () => box(p).scrollHeight - 100;
    await p.lay('chat', scrolls(100));
    await wait(1000);
    const was = end();
    assert.ok(was - box(p).scrollTop <= 80, 'it opened at its newest answer, near its end');
    if (touched) await p.fire('chat', 'onWheel');
    await p.show(of([answer(10), answer(20)], false));
    await p.show(of([answer(10), answer(20), { ...did, id: 30 }], false));
    await p.show(of([answer(10), answer(20), { ...did, id: 30 }], true));
    assert.ok(end() > was + 20);
    assert.equal(box(p).scrollTop, end(), touched ? 'touched' : 'as it opened');
    await p.close();
  }
});

test('its history comes at the second try, with a newer answer than the long one they read: they stay at that one, and «New» leads to the other', async () => {
  const long: Turn = { kind: 'answer', id: 20, at: '', text: ['answer 20', ...Array.from({ length: 12 }, (_, i) => `line ${i}`)].join('\n\n'), cut: false };
  const p = await draw(of([answer(10), long], true, 'failed'));
  await p.lay('chat', scrolls(60));
  await wait(1000);
  const stood = stands(p, 'answer 20');
  assert.ok(stood >= 0 && stood < 60, 'it opened at its first line');
  await p.show(of([answer(5), answer(10), long, answer(40)], true));
  assert.equal(stands(p, 'answer 20'), stood);
  assert.notEqual(p.text('chat-new'), null);
  await p.close();
});
