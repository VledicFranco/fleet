// While a session's browser stands in its place its conversation is not drawn (browser/browser.css): drawn again, the line that was read stands where it stood, also
// when more came in above it meanwhile. And where it stands while Claude writes in it. Lysica's, folded to her line: lysica/folded.test.ts. And what hers does for replies the owner has yet to read (lysica/unread.test.ts) a worker's does not.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { sendPrompt, wsManager } from '../data/index.ts';
import { draw, hub, hubSocket, newPage, wait, type Drawn } from '../page.testkit.ts';
import { Chat } from './Chat.tsx';
import { fleet, session } from './lost.testkit.ts';
import type { Talk } from './Chat.tsx';
import { turnsFrom, type Turn } from './turns.ts';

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

/** An answer higher than the view. */
const long = (id: number): Turn => ({ kind: 'answer', id, at: '', text: [`answer ${id}`, ...Array.from({ length: 12 }, (_, i) => `line ${i}`)].join('\n\n'), cut: false });

test('an answer that came while the browser covered the conversation is read from its first line as it is uncovered, also where its words came as they were written; one they saw begin is where they left it', async () => {
  const writes = (id: number): Turn => ({ kind: 'says', id, at: '', text: 'answer 30', live: true });
  for (const [before, meanwhile, from] of [[[], [], true], [[], [writes(30)], true], [[writes(30)], [writes(30)], false]] as const) {
    const at = (more: readonly Turn[], drawn: boolean) => of([answer(10), answer(20), ...more], drawn), p = await draw(at(before, true));
    await p.lay('chat', scrolls(100));
    await wait(1000);
    await p.show(at(before, false));
    await p.show(at(meanwhile, false));
    await p.show(at([long(30)], false));
    await p.show(at([long(30)], true));
    const first = stands(p, 'answer 30');
    if (from) assert.ok(first >= 0 && first < 100, `its first line is in sight: ${first}`); else assert.equal(box(p).scrollTop, box(p).scrollHeight - 100, 'they were at its end, and are');
    await p.close();
  }
});

test('it opened with nothing said yet, and two long answers came before its history did, or did not: they stay at the first, which they read, and «New» leads to the other', async () => {
  for (const load of ['loaded', 'failed'] as const) {
    const p = await draw(of([], true, 'loading'));
    await p.lay('chat', scrolls(60));
    await wait(1000);
    await p.show(of([long(10)], true, 'loading'));
    await wait(1000);
    const stood = stands(p, 'answer 10');
    assert.ok(stood >= 0 && stood < 60, 'at its first line');
    await p.show(of([long(10), long(20)], true, 'loading'));
    assert.deepEqual([stands(p, 'answer 10'), p.text('chat-new') !== null], [stood, true]);
    await p.show(of([long(10), long(20)], true, load));
    // What says that it did not load stands above it, and moves nobody either.
    assert.deepEqual([stands(p, 'answer 10'), p.text('chat-new') !== null], [stood, true], load);
    await p.close();
  }
});

test('they sent something while its history was on its way: as that comes they go on to the end, where their words will stand, and not back to its newest answer', async () => {
  const socket = hubSocket();
  hub.set('/api/sessions/s/prompt', () => new Promise(() => undefined)); // on its way for as long as the test lasts
  wsManager.start();
  await socket.opens(fleet());
  const p = await draw(of([answer(10), long(20)], true, 'loading')), end = () => box(p).scrollHeight - 60;
  await p.lay('chat', scrolls(60));
  await wait(1000);
  assert.ok(end() - box(p).scrollTop > 80, 'it opened at the first line of its newest answer');
  await act(async () => { void sendPrompt('s', 's', 'go on').catch(() => undefined); });
  await p.show(of([answer(10), long(20)], true, 'loading'));
  assert.equal(box(p).scrollTop, end(), 'on the way to the end');
  await p.show(of([answer(5), answer(10), long(20)], true));
  assert.equal(box(p).scrollTop, end());
  await p.close();
  wsManager.stop();
});

/** What Claude writes just now, a paragraph a line. */
const writing = (words: string, lines: number): string => [words, ...Array.from({ length: lines }, (_, i) => `line ${i}`)].join('\n\n');
/** The view told of its own scrolling as a browser does it, a frame later. */
const scrolled = (p: Drawn) => p.fire('chat', 'onScroll');

test('they went up in what Claude writes, and it is done before their browser told the page of that: «New» stays, and leads to its end', async () => {
  const asked: Turn = { kind: 'told', id: 10, at: '', text: 'go', cut: false }, says = (lines: number): Turn => ({ kind: 'says', id: 10.001, at: '', text: writing('it begins', lines), live: true });
  const p = await draw(of([asked], true));
  await p.lay('chat', scrolls(60));
  await wait(1000);
  await p.show(of([asked, says(12)], true));
  await scrolled(p);
  assert.equal(p.props('chat-new')['aria-label'], 'Go to what is new', 'its first line went by above, at the foot of it');
  await p.fire('chat', 'onKeyDown'); // «Home»
  await p.lay('chat', { scrollTop: 0 } as never, false);
  await p.show(of([asked, { kind: 'answer', id: 10.001, at: '', text: writing('it begins', 24), cut: false }], true));
  await scrolled(p);
  assert.equal(box(p).scrollTop, 0, 'they are where they read');
  assert.notEqual(p.text('chat-new'), null);
  await p.tap('chat-new');
  await scrolled(p);
  assert.equal(box(p).scrollTop, box(p).scrollHeight - 60);
  assert.equal(p.text('chat-new'), null);
  await p.close();
});

test('a page opened while Claude writes, and they read further up in that before the history came: the line they read stays where it is, and nothing of the history is new', async () => {
  const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(), event = (id: number, kind: string, data: object) => ({ id, at: at(id), kind, sessionId: 's', data }) as never;
  const words = [{ id: 'm', at: at(30), text: writing('it begins', 24) }], before = [event(1, 'hook.UserPromptSubmit', { prompt: 'first' }), event(2, 'hook.Stop', { lastMessage: 'the oldest answer' }), event(20, 'hook.UserPromptSubmit', { prompt: 'second' })];
  const p = await draw(of(turnsFrom([], '', words), true, 'loading'));
  await p.lay('chat', scrolls(60));
  await wait(1000);
  await p.fire('chat', 'onWheel');
  await p.lay('chat', { scrollTop: 100 } as never, false);
  await scrolled(p);
  const stood = stands(p, 'line 3');
  await p.show(of(turnsFrom(before, '', words), true));
  await scrolled(p);
  assert.deepEqual([stands(p, 'line 3'), p.text('chat-new')], [stood, null]);
  // What comes after it is new, and is led to.
  await p.show(of(turnsFrom([...before, event(40, 'hook.Stop', { lastMessage: words[0].text, said: { id: 'm', at: at(30) } })], '', words), true));
  assert.deepEqual([stands(p, 'line 3'), p.text('chat-new') !== null], [stood, true]);
  await p.close();
});
