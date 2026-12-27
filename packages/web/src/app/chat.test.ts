// The height of the conversation under a phone's canvas while a question waits folded over it (app/Chat.tsx, useChatSplit; mission/sheet.ts tells what that
// question lacks), driven as the line between the two is: by keys and by a finger, whose tap acts as its click comes.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { draw, happens, newPage, put, type Drawn } from '../page.testkit.ts';
import { ChatPane, useChatSplit, type ChatSplit } from './Chat.tsx';

const HIGH = 844;
let chat: ChatSplit;
/** Whether each drawing since was of her line alone. */
let alone: boolean[] = [];
/** `tall`: at her address, where the conversation is the page. */
function Shell({ tall = false }: { tall?: boolean }) {
  chat = useChatSplit(tall);
  alone.push(chat.pane.alone);
  return createElement(ChatPane, { ...chat.pane, covered: false, onLeave: () => undefined, children: createElement('input', { 'data-testid': 'beside' }) });
}
/** An upright phone whose owner chose `height` for the conversation. */
const start = async (height: number): Promise<Drawn> => {
  newPage();
  location.hash = '#/';
  put('innerWidth', 390);
  put('innerHeight', HIGH);
  put('matchMedia', (q: string) => ({ matches: q.includes('max-width: 700px'), addEventListener: () => undefined, removeEventListener: () => undefined }));
  put('MutationObserver', class { observe() { /* nothing comes */ } disconnect() { /* gone */ } });
  localStorage.setItem('fleet.chat.height', JSON.stringify(height));
  return draw(createElement(Shell));
};
/** How high it is drawn, and the height that is kept for the owner. */
const now = () => [chat.pane.size, JSON.parse(localStorage.getItem('fleet.chat.height') ?? 'null') as number | null];
const key = (p: Drawn, k: string) => p.fire('chat-grip', 'onKeyDown', { key: k, preventDefault: () => undefined });
const lacks = (px: number | null, anew = false) => act(async () => { chat.lacks(px, anew); });
type Grip = Record<'onPointerDown' | 'onPointerMove' | 'onPointerUp', (e: object) => void>;
const finger = (y: number) => ({ button: 0, pointerId: 1, clientX: 100, clientY: y, preventDefault: () => undefined, currentTarget: { setPointerCapture: () => undefined } });

beforeEach(() => newPage());

test('a question folded over the conversation takes what its answers lack and nothing of the height the owner chose: more than it leaves is chosen by no key, a way down and up again leaves the height theirs, and the next question takes its own', async () => {
  const p = await start(500);
  assert.deepEqual(now(), [500, 500]);
  await lacks(120);
  assert.deepEqual([...now(), chat.pane.most], [380, 500, 380], 'it gives way, and that is its most while the question waits');
  await lacks(40);
  assert.deepEqual(now(), [340, 500], 'the same question lacks more: lower still');
  await lacks(null);
  await lacks(120);
  for (const k of ['ArrowUp', 'End']) { await key(p, k); assert.deepEqual(now(), [380, 500], `${k}: no higher, and nothing chosen`); }
  await key(p, 'ArrowDown');
  assert.deepEqual(now(), [356, 356], 'made smaller under the question: that is chosen');
  await key(p, 'ArrowUp');
  assert.deepEqual(now(), [380, 500], 'as high as the question lets again: the height from before it is kept');
  await key(p, 'ArrowDown');
  await lacks(null);
  assert.deepEqual(now(), [356, 356], 'left smaller, it stays so once nothing waits');
  // Another question, which lacks less: by that much, counted from the owner's height.
  await key(p, 'End');
  const most = chat.pane.most;
  assert.deepEqual(now(), [most, most]);
  await lacks(30);
  assert.deepEqual(now(), [most - 30, most]);
  await lacks(null);
  assert.deepEqual(now(), [most, most], 'nothing waits: the owner\'s height');
  await p.close();
});

test('a question that leaves no conversation folds it to her line, and the height is kept for after', async () => {
  const p = await start(500);
  await lacks(460);
  assert.deepEqual([...now(), chat.pane.alone], [88, 500, true]);
  await lacks(null);
  assert.deepEqual([...now(), chat.pane.alone], [500, 500, false]);
  await p.close();
});

test('a finger that lets go before the page drew its last move leaves the line where it was last', async () => {
  const p = await start(300), grip = p.props('chat-grip') as unknown as Grip;
  await act(async () => { grip.onPointerDown(finger(HIGH - 300)); });
  // Two moves and the end of the touch, with no drawing between them.
  await act(async () => { grip.onPointerMove(finger(HIGH - 340)); grip.onPointerMove(finger(HIGH - 500)); grip.onPointerUp({}); });
  assert.deepEqual(now(), [500, 500]);
  await p.close();
});

test('another question takes the place of the one before: what it lacks is counted from the owner\'s height in one drawing, and a conversation folded to her line is not drawn open in between', async () => {
  const p = await start(500);
  await lacks(460);
  assert.deepEqual([...now(), chat.pane.alone, chat.own], [88, 500, true, 500]);
  alone = [];
  await lacks(470, true);
  assert.deepEqual([...now(), alone.includes(false)], [88, 500, false], 'as large: her line alone all along, with what stands over it');
  await lacks(120, true);
  assert.deepEqual(now(), [380, 500], 'one that lacks less: by that much under the owner\'s height, not under her line');
  await lacks(40);
  assert.deepEqual(now(), [340, 500], 'the same one lacks more, as it stands now: lower still');
  await lacks(0, true);
  assert.deepEqual([...now(), chat.pane.most], [500, 500, 844 - 170 - 64], 'one whose answers are whole there: nothing is held back');
  await p.close();
});

test('a visit to her address under a question leaves the height that question holds back: as high as it lets again, it is the one from before', async () => {
  const p = await start(500);
  await lacks(120);
  await key(p, 'ArrowDown');
  assert.deepEqual(now(), [356, 356]);
  await p.show(createElement(Shell, { tall: true }));
  assert.deepEqual([chat.pane.size, chat.pane.full, chat.own], [844 - 64, true, null], 'there it is the page');
  await p.show(createElement(Shell, { tall: false }));
  await key(p, 'ArrowUp');
  assert.deepEqual(now(), [380, 500]);
  await p.close();
});

test('a tap on the line acts as its click comes and not as the finger lifts, for what it draws lies under that finger by then; the click a short drag still brings presses nothing that came under it', async () => {
  const p = await start(88), grip = () => p.props('chat-grip') as unknown as Grip;
  await happens('pointerdown'); // a drag in a test before this one waits for its click on this window still
  await act(async () => { grip().onPointerDown(finger(HIGH - 88)); grip().onPointerUp({}); });
  assert.deepEqual([...now(), chat.pane.alone], [88, 88, true], 'the finger lifted: nothing yet');
  await p.tap('chat-grip');
  assert.deepEqual(now(), [354, 354], 'its click: open, as high as a tap opens it');
  await p.tap('chat-grip');
  assert.deepEqual([...now(), chat.pane.alone], [88, 88, true], 'and folded to her line again');
  // Ten pixels, which a browser still takes for a tap: the click it sends goes to whatever lies under the finger after the drag was drawn.
  const taken: string[] = [], click = (detail: number) => ({ detail, stopPropagation: () => taken.push('stopped'), preventDefault: () => taken.push('prevented') });
  const drag = () => act(async () => { grip().onPointerDown(finger(HIGH - 88)); grip().onPointerMove(finger(HIGH - 98)); grip().onPointerUp({}); });
  await drag();
  await happens('click', click(1));
  await happens('click', click(1));
  assert.deepEqual(taken, ['stopped', 'prevented'], 'that one click, and no other');
  await drag();
  await happens('click', click(0));
  await happens('click', click(1));
  assert.deepEqual(taken.length, 2, 'a key\'s click is the key\'s, and ends it');
  await drag();
  await happens('pointerdown');
  await happens('click', click(1));
  assert.deepEqual([taken.length, ...now()], [2, 88, 88], 'no click came with the drag: the next press is the owner\'s own');
  // A finger is never as still as a mouse: eight pixels of one are a tap still, whose click is the line's; of a mouse they are a drag.
  const moved = (pointerType: string) => act(async () => { const at = (y: number) => ({ ...finger(y), pointerType }); grip().onPointerDown(at(HIGH - 88)); grip().onPointerMove(at(HIGH - 96)); grip().onPointerUp({}); });
  await moved('mouse');
  await happens('click', click(1));
  assert.equal(taken.length, 4, 'a mouse dragged it, and its click is taken');
  await moved('touch');
  await happens('click', click(1));
  assert.deepEqual([taken.length, ...now()], [4, 88, 88], 'a finger did not: nothing is taken from its click');
  await p.tap('chat-grip');
  assert.deepEqual(now(), [354, 354], 'which opens the conversation');
  await p.close();
});

test('her line alone under a question that waits: it lacks nothing there and told of none, so it is asked what it would lack over the opened conversation before a tap or a key opens it; where it leaves none, they lead to her address and no height is chosen', async () => {
  const p = await start(88), asked: number[] = [];
  /** A question that leaves the conversation so much of the foot. */
  const leaves = (px: number) => { chat.would.current = (foot) => { asked.push(foot); return Math.max(0, foot - px); }; };
  leaves(60);
  await p.tap('chat-grip');
  assert.deepEqual([location.hash, ...now(), asked, chat.pane.most], ['#/lysica', 88, 88, [354], 88], 'a tap: her address, and what the question leaves is known from then on');
  location.hash = '#/';
  await key(p, 'End');
  assert.deepEqual([location.hash, asked.length], ['#/lysica', 1], 'known: not asked again');
  await lacks(null);
  location.hash = '#/';
  await key(p, 'ArrowUp');
  assert.deepEqual([location.hash, ...now(), asked], ['#/lysica', 88, 88, [354, 280]], 'the key that makes it higher: the same');
  // One that leaves a conversation: open, as high as it leaves, and the height a tap opens is the owner\'s for after.
  await lacks(null);
  location.hash = '#/';
  leaves(300);
  await p.tap('chat-grip');
  assert.deepEqual([location.hash, ...now()], ['#/', 300, 354]);
  await lacks(null);
  assert.deepEqual(now(), [354, 354]);
  await p.close();
});

test('a question that comes while the owner writes in a field of the conversation other than her line folds it no lower than the least that holds one, until nothing waits: her line alone would take the field from under their words; the next question decides for itself', async () => {
  const p = await start(500);
  await p.focus('beside');
  await lacks(460);
  assert.deepEqual([...now(), chat.pane.alone], [280, 500, false]);
  await lacks(30);
  await p.focus(null);
  await lacks(10);
  assert.deepEqual([...now(), chat.pane.alone], [280, 500, false], 'lacking more, and the field left: as it is, for as long as that question stands');
  await lacks(470, true);
  assert.deepEqual([...now(), chat.pane.alone], [88, 500, true], 'the next one, with nobody writing there: her line alone');
  await p.focus('beside');
  await lacks(null);
  assert.deepEqual(now(), [500, 500]);
  await p.focus(null);
  await lacks(460);
  assert.deepEqual([...now(), chat.pane.alone], [88, 500, true], 'nobody writes: folded as ever');
  await p.close();
});
