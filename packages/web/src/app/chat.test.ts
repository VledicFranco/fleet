// The height of the conversation under a phone's canvas while a question waits folded over it (app/Chat.tsx, useChatSplit; mission/sheet.ts tells what that
// question lacks), driven as the line between the two is: by keys and by a finger, whose tap acts as its click comes.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { draw, happens, newPage, put, wait, type Drawn } from '../page.testkit.ts';
import { ChatPane, fitted, useChatSplit, type ChatSplit } from './Chat.tsx';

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
type Grip = Record<'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel', (e: object) => void>;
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
  await act(async () => { grip().onPointerDown(finger(HIGH - 88)); grip().onPointerUp({}); });
  assert.deepEqual([...now(), chat.pane.alone], [88, 88, true], 'the finger lifted: nothing yet');
  await p.tap('chat-grip');
  assert.deepEqual(now(), [354, 354], 'its click: open, as high as a tap opens it');
  await p.tap('chat-grip');
  assert.deepEqual([...now(), chat.pane.alone], [88, 88, true], 'and folded to her line again');
  // Ten pixels of a mouse: a browser sends a click after any drag that ends on what it began on, and that click goes to whatever lies under the pointer after
  // the drag was drawn.
  const taken: string[] = [], click = (detail: number) => ({ detail, stopPropagation: () => taken.push('stopped'), preventDefault: () => taken.push('prevented') });
  const drag = () => act(async () => { grip().onPointerDown(finger(HIGH - 88)); grip().onPointerMove({ ...finger(HIGH - 98), pointerType: 'mouse' }); grip().onPointerUp({}); });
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
  // A press that did not drag has its click coming, and that click is the line's wherever the finger lifted. On the line it is the line's own (`tap`);
  // beside it, where a browser sends it to what lies under the finger, it presses nothing there and taps the line. One click, until the next press.
  const press = (ends: 'onPointerUp' | 'onPointerCancel' = 'onPointerUp') => act(async () => { grip().onPointerDown(finger(HIGH - 88)); grip()[ends]({ type: ends === 'onPointerUp' ? 'pointerup' : 'pointercancel' }); });
  const onLine = { closest: (what: string) => (what === '.chat-grip' ? {} : null) }, took = (): number => taken.length; // said: the checks above narrowed it
  taken.length = 0;
  await press();
  await happens('click', { ...click(1), target: onLine });
  assert.deepEqual([took(), ...now()], [0, 88, 88], 'on the line: the click is its own, and nothing is taken from it');
  await press();
  await happens('click', { ...click(1), target: { closest: () => null } });
  assert.deepEqual([taken.join(), ...now()], ['stopped,prevented', 354, 354], 'beside it: taken from what lies there, and the line\'s tap');
  await happens('click', click(1));
  assert.deepEqual([took(), ...now()], [2, 354, 354], 'that one click, and no other');
  await press();
  await happens('click', click(1));
  assert.deepEqual([took(), ...now()], [4, 88, 88], 'the next folds it to her line again');
  for (const [what, ends] of [['a key\'s click', () => happens('click', click(0))], ['the next press, anywhere', () => happens('pointerdown')], ['a press on the line', () => press('onPointerCancel')]] as const) {
    await press();
    await ends();
    await happens('click', click(1));
    assert.deepEqual([took(), ...now()], [4, 88, 88], `${what} ends the wait: the click after it is its own`);
  }
  await drag();
  await happens('click', { ...click(1), target: onLine });
  assert.deepEqual([took(), ...now()], [6, 88, 88], 'a drag\'s click is taken on the line too, where a mouse\'s lands, and taps nothing');
  // The tap is the line's as the page is when its click comes: pressed while open and folded by a key before the click, it opens.
  await p.tap('chat-grip');
  await press();
  await key(p, 'Home');
  assert.deepEqual(now(), [88, 88], 'folded by the key');
  await happens('click', click(1));
  assert.deepEqual([took(), ...now()], [8, 354, 354], 'and opened by the click that was still to come');
  await p.tap('chat-grip');
  // A finger or a pen is never as still as a mouse: one that is less than 16 px from where it came down, whichever way it went, has not dragged, so that the
  // click a browser still sends for it (Chromium up to 15 px) taps; a mouse drags from 4. A drag's click opens nothing.
  type Way = readonly [by: string, dragged: boolean, ...to: Array<readonly [across: number, up: number]>];
  const WAYS: Way[] = [['mouse', false, [0, 3]], ['mouse', false, [2, 3]], ['mouse', true, [0, 4]], ['mouse', true, [0, 8]], ['touch', false, [0, 8]], ['touch', false, [0, 15]],
    ['touch', false, [10, 10]], ['touch', false, [15, 0]], ['touch', false, [0, -15]], ['touch', false, [-15, 0]], ['touch', false, [10, 0], [0, 0], [-10, 0], [0, 0]], ['pen', false, [0, 15]],
    ['', false, [0, 15]], ['touch', true, [0, 16]], ['touch', true, [16, 0]], ['touch', true, [0, -16]], ['touch', true, [-16, 0]], ['touch', true, [12, 12]], ['touch', true, [-12, -12]],
    ['pen', true, [0, 16]], ['', true, [0, 16]]];
  for (const [by, dragged, ...to] of WAYS) {
    const before = took(), at = (across: number, up: number) => ({ ...finger(HIGH - 88 - up), clientX: 100 + across, pointerType: by });
    await act(async () => { grip().onPointerDown(at(0, 0)); for (const [across, up] of to) grip().onPointerMove(at(across, up)); grip().onPointerUp({}); });
    await happens('click', click(1));
    const how = `${by || 'a pointer that names no kind'} went ${to.map(([across, up]) => `${across} px across and ${up} up`).join(', then ')}`;
    assert.deepEqual([took() - before, chat.pane.alone], [2, dragged], `${how}: ${dragged ? 'a drag, whose click opens nothing' : 'no drag, and its click is the tap that opens the conversation'}`);
    if (!dragged) await p.tap('chat-grip');
    assert.equal(chat.pane.alone, true, 'her line alone again');
  }
  await press();
  await p.close();
  await happens('click', click(1));
  assert.equal(took(), 8 + 2 * WAYS.length, 'the line is gone, and so is its wait for a click');
});

test('what comes over her line alone, or goes from there, moves the line between the two: for half a second that takes no tap, for one on its way was meant for the answer that stood there; its keys are not held up', async () => {
  const p = await start(88), beside = { detail: 1, stopPropagation: () => undefined, preventDefault: () => undefined, target: { closest: () => null } };
  const presses = async () => { await act(async () => { const grip = p.props('chat-grip') as unknown as Grip; grip.onPointerDown(finger(HIGH - 88)); grip.onPointerUp({}); }); await happens('click', beside); };
  for (const high of [150, 88]) {
    await p.lay('chat-pane', { clientHeight: high });
    for (const ms of [0, 100, 300]) {
      await wait(ms);
      await p.tap('chat-grip');
      assert.deepEqual([...now(), chat.pane.alone], [88, 88, true], `${high} px high, ${ms} ms on: a tap on it`);
      await presses();
      assert.deepEqual([...now(), chat.pane.alone], [88, 88, true], `${high} px high, ${ms} ms on: one whose finger lifted beside it`);
    }
    await wait(60);
    await p.tap('chat-grip');
    assert.deepEqual(now(), [354, 354], 'then it is the owner\'s own');
    await p.tap('chat-grip');
    assert.deepEqual(now(), [88, 88], 'and what the owner does with it holds nothing up');
  }
  await p.lay('chat-pane', { clientHeight: 150 });
  await key(p, 'ArrowUp');
  assert.deepEqual([...now(), chat.pane.alone], [280, 280, false]);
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

test('her words over her line have the most that leaves a card folded over them its answers, and more than one line only where its question is whole too: all their lines, one, or none; it goes by what each would take and not by what is drawn now, so it does not go to and fro, and under an answered card nothing changes', async () => {
  /** Her line alone, with her words over it as the stylesheet draws them by that word. */
  const HIGHS: Record<string, number> = { '': 231.4, one: 129, none: 85 };
  let words = '';
  const pane = { setAttribute: (_: string, to: string) => { words = to; }, removeAttribute: () => { words = ''; }, getBoundingClientRect: () => ({ height: HIGHS[words]! }) } as unknown as HTMLElement;
  /** A card that leaves the conversation so much of the foot. */
  const leaves = (px: number) => (foot: number) => Math.max(0, foot - px);
  for (const [px, has, high] of [[232, '', 232], [231, 'one', 129], [129, 'one', 129], [128, 'none', 85], [40, 'none', 85]] as const) {
    for (words of ['', 'one', 'none']) {
      const from = words;
      assert.deepEqual([fitted(pane, leaves(px)), words], [high, has], `${px} px left, from «${from}»`);
      assert.deepEqual([fitted(pane, leaves(px)), words], [high, has], `${px} px left, looked at again`);
    }
  }
  for (words of ['', 'one', 'none']) { const stood = words; assert.deepEqual([fitted(pane, () => null), words], [HIGHS[stood] === 231.4 ? 232 : HIGHS[stood], stood], 'answered, the card stays its moment'); }
  // What it asks takes all but one line of them, and never that one: `asks` is what the question leaves of the foot, less than its answers do.
  for (const [asks, px, has] of [[232, 400, ''], [231, 400, 'one'], [40, 400, 'one'], [40, 129, 'one'], [40, 128, 'none']] as const) {
    words = '';
    assert.deepEqual([fitted(pane, (foot, asked) => leaves(asked ? asks : px)(foot)), words], [HIGHS[has] === 231.4 ? 232 : HIGHS[has], has], `${asks} px left by the question, ${px} by the answers`);
  }
  assert.deepEqual([fitted(pane, null), words], [232, ''], 'and with no card there they have all their lines');

  // The sheet asks for it while the conversation is her line alone, and only then. Where her words have no line, the line between the two is pressed for them.
  for (const [lack, led] of [[0, 0], [5, 1]] as const) {
    const p = await start(88);
    let pressed = 0;
    chat.leads.current = () => { pressed++; };
    chat.words.current.lacks = () => lack;
    assert.equal(await act(async () => chat.words.current.fit?.(true)), chat.room.bottom);
    await p.tap('chat-grip');
    assert.deepEqual([pressed, chat.pane.alone, chat.words.current.fit], [led, false, null], `the answers lack ${lack} px`);
    await p.close();
  }
});
