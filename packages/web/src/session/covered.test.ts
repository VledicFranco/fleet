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

/** Events of a session and words of Claude's, minute by minute, as its page has them. */
const minute = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
const event = (id: number, kind: string, data: object, at = id) => ({ id, at: minute(at), kind, sessionId: 's', data }) as never;
const HISTORY = [event(1, 'hook.UserPromptSubmit', { prompt: 'first' }), event(2, 'hook.Stop', { lastMessage: 'the oldest answer' }), event(20, 'hook.UserPromptSubmit', { prompt: 'second' })];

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
  const words = [{ id: 'm', at: minute(30), text: writing('it begins', 24) }];
  const p = await draw(of(turnsFrom([], '', words), true, 'loading'));
  await p.lay('chat', scrolls(60));
  await wait(1000);
  await p.fire('chat', 'onWheel');
  await p.lay('chat', { scrollTop: 100 } as never, false);
  await scrolled(p);
  const stood = stands(p, 'line 3');
  await p.show(of(turnsFrom(HISTORY, '', words), true));
  await scrolled(p);
  assert.deepEqual([stands(p, 'line 3'), p.text('chat-new')], [stood, null]);
  // What comes after it is new, and is led to.
  await p.show(of(turnsFrom([...HISTORY, event(40, 'hook.Stop', { lastMessage: words[0].text, said: { id: 'm', at: minute(30) } })], '', words), true));
  assert.deepEqual([stands(p, 'line 3'), p.text('chat-new') !== null], [stood, true]);
  await p.close();
});

test('they are part-way up in what Claude writes as it is done: «New» leads to its end, also once they went on up to its first line, and is gone as they read down to it', async () => {
  const asked: Turn = { kind: 'told', id: 10, at: '', text: 'go', cut: false }, says: Turn = { kind: 'says', id: 10.001, at: '', text: writing('it begins', 12), live: true }, done: Turn = { kind: 'answer', id: 10.001, at: '', text: writing('it begins', 24), cut: false };
  const wrong: string[] = [];
  for (const then of ['press', 'go up', 'read down'] as const) {
    const p = await draw(of([asked], true)), end = () => box(p).scrollHeight - 60, goes = async (top: number) => { await p.fire('chat', 'onWheel'); await p.lay('chat', { scrollTop: top } as never, false); await scrolled(p); };
    await p.lay('chat', scrolls(60));
    await wait(1000);
    await p.show(of([asked, says], true));
    await scrolled(p);
    await goes(120);
    assert.ok(stands(p, 'it begins') < 0 && end() - 120 > 80, 'between its first line and its end');
    await p.show(of([asked, done], true));
    assert.equal(box(p).scrollTop, 120, 'they are where they read');
    if (then === 'read down') { await goes(end()); if (p.text('chat-new') !== null) wrong.push(then); await p.close(); continue; }
    if (then === 'go up') await goes(0);
    if (p.text('chat-new') === null) wrong.push(`${then}: gone`);
    else { await p.tap('chat-new'); if (box(p).scrollTop !== end()) wrong.push(`${then}: to ${box(p).scrollTop}`); }
    await p.close();
  }
  assert.deepEqual(wrong, []);
});

test('Claude wrote and was done under what they read, and they saw nothing of it: «New» leads to its first line, as to any answer', async () => {
  const p = await draw(of([long(10), answer(11)], true)), says: Turn = { kind: 'says', id: 11.001, at: '', text: writing('it begins', 12), live: true };
  await p.lay('chat', scrolls(60));
  await wait(1000);
  await p.fire('chat', 'onWheel');
  await p.lay('chat', { scrollTop: 0 } as never, false);
  await scrolled(p);
  await p.show(of([long(10), answer(11), says], true));
  await p.show(of([long(10), answer(11), { kind: 'answer', id: 11.001, at: '', text: writing('it begins', 24), cut: false }], true));
  await p.tap('chat-new');
  assert.ok(stands(p, 'it begins') >= 0 && stands(p, 'it begins') < 60, String(stands(p, 'it begins')));
  await p.close();
});

test('they read down by hand into what Claude writes, past the first line «New» led to, and it is done: «New» leads to its end, not back up', async () => {
  const p = await draw(of([long(10)], true)), says: Turn = { kind: 'says', id: 11.001, at: '', text: writing('it begins', 12), live: true };
  await p.lay('chat', scrolls(60));
  await wait(1000);
  await p.fire('chat', 'onWheel');
  await p.lay('chat', { scrollTop: 0 } as never, false);
  await scrolled(p);
  await p.show(of([long(10), says], true));
  const into = stands(p, 'it begins') + 100;
  await p.lay('chat', { scrollTop: into } as never, false);
  await scrolled(p);
  assert.ok(stands(p, 'it begins') < 0 && p.text('chat-new') !== null, 'into it, and short of its end');
  await p.show(of([long(10), { kind: 'answer', id: 11.001, at: '', text: writing('it begins', 24), cut: false }], true));
  await p.tap('chat-new');
  assert.equal(box(p).scrollTop, box(p).scrollHeight - 60);
  await p.close();
});

/** A turn with a sentence before its step and an answer after it, which is written yet or done; and the reader's own hand. */
const sentence: Turn = { kind: 'says', id: 11.001, at: '', text: writing('it looks', 12) }, step: Turn = { ...did, id: 12 };
const writes: Turn = { kind: 'says', id: 12.001, at: '', text: writing('it begins', 12), live: true }, wrote: Turn = { kind: 'answer', id: 12.001, at: '', text: writing('it begins', 24), cut: false };
const goes = async (p: Drawn, top: number) => { await p.fire('chat', 'onWheel'); await p.lay('chat', { scrollTop: top } as never, false); await scrolled(p); };

test('a sentence, a step and an answer come under what they read, and they read down into the answer as it is done: «New» leads to its end, not back up to the sentence', async () => {
  const p = await draw(of([long(10)], true));
  await p.lay('chat', scrolls(60));
  await wait(1000);
  await goes(p, 0);
  await p.show(of([long(10), sentence], true));
  await p.show(of([long(10), sentence, step, writes], true));
  await goes(p, stands(p, 'it begins') + 100);
  assert.ok(stands(p, 'it begins') < 0 && p.text('chat-new') !== null, 'into the answer, and short of its end');
  await p.show(of([long(10), sentence, step, wrote], true));
  await p.tap('chat-new');
  assert.equal(box(p).scrollTop, box(p).scrollHeight - 60);
  await p.close();
});

test('they followed a sentence, a step and an answer at the foot, went part-way up in the answer, and it is done: at the top «New» is still there, and leads to its end', async () => {
  const asked: Turn = { kind: 'told', id: 10, at: '', text: 'go', cut: false }, p = await draw(of([asked], true));
  await p.lay('chat', scrolls(60));
  await wait(1000);
  await p.show(of([asked, sentence], true));
  await scrolled(p);
  await p.show(of([asked, sentence, step, writes], true));
  await scrolled(p);
  await goes(p, box(p).scrollTop - 100);
  assert.ok(stands(p, 'it begins') < 0 && box(p).scrollHeight - 60 - box(p).scrollTop > 80, 'part-way up in the answer');
  await p.show(of([asked, sentence, step, wrote], true));
  await goes(p, 0);
  assert.notEqual(p.text('chat-new'), null);
  await p.tap('chat-new');
  assert.equal(box(p).scrollTop, box(p).scrollHeight - 60);
  await p.close();
});

test('an answer of an earlier turn that was missed comes in above what Claude writes, and that is done: «New» still leads to the one they never saw', async () => {
  const asked: Turn = { kind: 'told', id: 11, at: '', text: 'go', cut: false }, missed: Turn = { kind: 'answer', id: 10.5, at: '', text: writing('the missed one', 12), cut: false };
  const p = await draw(of([answer(10), asked, writes], true));
  await p.lay('chat', scrolls(60));
  await wait(1000);
  await goes(p, box(p).scrollTop + stands(p, 'it begins') + 100);
  await p.show(of([answer(10), missed, asked, writes], true));
  await p.show(of([answer(10), missed, asked, wrote], true));
  await p.tap('chat-new');
  assert.ok(stands(p, 'the missed one') >= 0 && stands(p, 'the missed one') < 60, String(stands(p, 'the missed one')));
  await p.close();
});

test('they are back up at the first line of what «New» led to, and an answer comes before their browser told the page of that: «New» stays, and leads to the answer', async () => {
  const asked: Turn = { kind: 'told', id: 10, at: '', text: 'go', cut: false }, says: Turn = { kind: 'says', id: 10.001, at: '', text: writing('it begins', 12) };
  const p = await draw(of([asked], true));
  await p.lay('chat', scrolls(60));
  await wait(1000);
  await p.show(of([asked, says], true));
  await scrolled(p);
  await p.fire('chat', 'onKeyDown');
  await p.lay('chat', { scrollTop: 0 } as never, false);
  await p.show(of([asked, says, long(20)], true));
  await scrolled(p);
  await p.tap('chat-new');
  assert.ok(stands(p, 'answer 20') >= 0 && stands(p, 'answer 20') < 60, String(stands(p, 'answer 20')));
  await p.close();
});

test('«New» leads to what Claude began to say before the history came, also once that is there', async () => {
  const one = { id: 'm', at: minute(30), text: writing('it begins', 12) }, two = { id: 'n', at: minute(31), text: writing('and goes on', 12) };
  const p = await draw(of(turnsFrom([], '', [one]), true, 'loading'));
  await p.lay('chat', scrolls(60));
  await wait(1000);
  await p.fire('chat', 'onWheel');
  await p.lay('chat', { scrollTop: 40 } as never, false);
  await scrolled(p);
  await p.show(of(turnsFrom([], '', [one, two]), true, 'loading'));
  assert.notEqual(p.text('chat-new'), null);
  await p.show(of(turnsFrom(HISTORY, '', [one, two]), true));
  assert.notEqual(p.text('chat-new'), null, 'the history is there');
  await p.tap('chat-new');
  assert.ok(stands(p, 'and goes on') >= 0 && stands(p, 'and goes on') < 60, String(stands(p, 'and goes on')));
  await p.close();
});

test('behind the browser the history comes and Claude is done with what they had begun to read: uncovered, the line they read stands where it stood', async () => {
  const words = [{ id: 'm', at: minute(30), text: writing('it begins', 24) }], before = turnsFrom([], '', words), done = [...HISTORY, event(40, 'hook.Stop', { lastMessage: words[0].text, said: { id: 'm', at: minute(30) } })];
  const p = await draw(of(before, true, 'loading'));
  await p.lay('chat', scrolls(60));
  await wait(1000);
  await p.fire('chat', 'onWheel');
  await p.lay('chat', { scrollTop: 100 } as never, false);
  await scrolled(p);
  const stood = stands(p, 'line 3');
  await p.show(of(before, false, 'loading'));
  await p.show(of(turnsFrom(HISTORY, '', words), false));
  await p.show(of(turnsFrom(done, '', words), false));
  await p.show(of(turnsFrom(done, '', words), true));
  assert.equal(stands(p, 'line 3'), stood);
  await p.close();
});

test('the end of a step that was missed comes, and gives the sentence after it another number between lines that stay: «New» still leads to it', async () => {
  const said = event(5, 'hook.MessageDisplay', { id: 'm', at: minute(4), text: writing('it begins', 12) }), first = [event(1, 'hook.UserPromptSubmit', { prompt: writing('go', 12) }), event(2, 'hook.PreToolUse', { tool: 'Read', input: 'a' })];
  const all = [...first, said, event(9, 'hook.PreToolUse', { tool: 'Edit', input: 'b' })];
  const p = await draw(of(turnsFrom(first), true)), late = [...all, event(3, 'hook.PostToolUse', { tool: 'Read' })];
  await p.lay('chat', scrolls(60));
  await wait(1000);
  await p.fire('chat', 'onWheel');
  await p.lay('chat', { scrollTop: 0 } as never, false);
  await scrolled(p);
  await p.show(of(turnsFrom(all), true));
  const [was, is] = [turnsFrom(all), turnsFrom(late)].map((t) => t.map((x) => x.id));
  assert.deepEqual([was.length, was[0], was.at(-1), was[2] === is[2]], [is.length, is[0], is.at(-1), false], 'only a number in the middle is another');
  await p.show(of(turnsFrom(late), true));
  await p.tap('chat-new');
  assert.ok(stands(p, 'it begins') >= 0 && stands(p, 'it begins') < 60, String(stands(p, 'it begins')));
  await p.close();
});
