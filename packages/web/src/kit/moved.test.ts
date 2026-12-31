// The one rule for what asks (UX.md rule 2): a button takes no tap for 450 ms after it came, changed its words or moved,
// whatever moved it, and no other button waits with it.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { draw, newPage, wait, type Drawn } from '../page.testkit.ts';
import { AnswerButton, StillBox } from './widgets.tsx';
import { SECOND_TAP_MS, useMoved, useStill } from './moved.ts';

let taken: string[] = [];
const ask = (id: string, answers: string, label = 'Approve') => createElement(AnswerButton, { key: id, answers, onClick: () => { taken.push(answers); }, 'data-testid': id, children: label });
const list = (...asks: JSX.Element[]) => createElement('section', null, createElement('div', { 'data-testid': 'list' }, asks));
/** Whether a tap on it is taken now, which the button shows too. */
const takes = async (p: Drawn, id = 'one') => {
  const n = taken.length, held = p.props(id)['aria-disabled'] === true;
  await p.tap(id);
  assert.equal(taken.length > n, !held, 'it shows what it does');
  return taken.length > n;
};
const open = async (...asks: JSX.Element[]) => { const p = await draw(list(...asks)); await wait(500); return p; };
beforeEach(() => { newPage(); taken = []; });

test('what gives much away is handed a length of its own, longer than a second tap on what seemed not to react; the others keep 450 ms', async () => {
  const Much = () => { const { ref, held, takes: now } = useStill<HTMLButtonElement>('much', SECOND_TAP_MS); return createElement('button', { ref, 'aria-disabled': held || undefined, onClick: () => { if (now()) taken.push('much'); }, 'data-testid': 'much' }, 'Give'); };
  const p = await draw(list(createElement(Much, { key: 'much' }), ask('one', 'npm test')));
  await wait(600);
  assert.deepEqual([await takes(p, 'much'), await takes(p, 'one'), SECOND_TAP_MS], [false, true, 900]);
  await wait(320);
  assert.equal(await takes(p, 'much'), true);
  await p.close();
});

test('it takes no tap for 450 ms after it came, and after it asks or says something else', async () => {
  const p = await draw(list(ask('one', 'npm test')));
  assert.equal(await takes(p), false);
  await wait(440);
  assert.equal(await takes(p), false);
  await wait(20);
  assert.equal(await takes(p), true);
  await p.show(list(ask('one', 'rm -rf build')));
  assert.equal(await takes(p), false, 'another question under the same button');
  await wait(460);
  assert.equal(await takes(p), true);
  await p.show(list(ask('one', 'rm -rf build', 'Deny')));
  assert.equal(await takes(p), false, 'the same question, another answer');
  await wait(460);
  await p.show(list(ask('one', 'rm -rf build', 'Deny')));
  assert.equal(await takes(p), true, 'drawn again as it was, it stands');
  await p.close();
});

test('what is shown in turns takes no tap for 450 ms after each change, also where what was there before is back within that moment', async () => {
  const Turns = ({ now }: { now: string }) => createElement('p', { 'data-testid': 'turns' }, useMoved(now) ? 'moved' : 'stands'), turn = (now: string) => createElement(Turns, { now });
  const p = await draw(turn('foot')), says: Array<string | null> = [p.text('turns')];
  for (const [now, ms] of [['under', 100], ['foot', 440], ['foot', 20], ['under', 460]] as const) { await p.show(turn(now)); says.push(p.text('turns')); await wait(ms); says.push(p.text('turns')); }
  assert.deepEqual(says, ['stands', 'moved', 'moved', 'moved', 'moved', 'moved', 'stands', 'moved', 'stands']);
  await p.close();
});

test('moved, it waits again: told by the browser, or found by the tap that came before the browser told', async () => {
  const p = await open(ask('one', 'a'), ask('two', 'b'));
  await p.lay('one', { offsetTop: 74 });
  assert.equal(p.props('one')['aria-disabled'], true);
  assert.deepEqual([await takes(p), await takes(p, 'two')], [false, true], 'only the one that moved');
  await wait(460);
  assert.equal(await takes(p), true);
  await p.lay('one', { offsetTop: 114 }, false);
  await p.tap('one');
  assert.equal(taken.length, 2, 'in the same frame');
  assert.equal(p.props('one')['aria-disabled'], true);
  await wait(460);
  assert.equal(await takes(p), true);
  await p.close();
});

test('something that comes above pushes it; a pixel of rounding is no move, and many of them are one', async () => {
  const p = await open(ask('one', 'a'));
  await p.show(list(ask('zero', 'b'), ask('one', 'a')));
  assert.equal(await takes(p), false);
  await wait(460);
  for (const down of [1, 2]) { await p.lay('one', { offsetTop: down }); assert.equal(await takes(p), true, `${down} px`); }
  await p.lay('one', { offsetTop: 3 });
  assert.equal(await takes(p), false);
  await p.close();
});

test('scrolled by the owner it stands; pulled along by a list that got shorter, or gliding on after a push, it moved', async () => {
  const p = await open(ask('one', 'a'));
  await p.lay('list', { scrollHeight: 900, clientHeight: 400 });
  await p.lay('list', { scrollTop: 300 });
  assert.equal(await takes(p), true);
  // Another card went: the list is shorter, and its end comes down with it.
  await p.lay('list', { scrollHeight: 600, scrollTop: 200 });
  assert.equal(await takes(p), false);
  await wait(300);
  await p.lay('list', { scrollTop: 100 });
  await wait(300);
  assert.equal(await takes(p), false, '450 ms from where it came to rest');
  await wait(200);
  assert.equal(await takes(p), true);
  await p.close();
});

/** Whether a tap in the box goes on to what is in it; `detail`: 0 of a key's own click. */
const goesIn = async (p: Drawn, detail = 1, on = 'button') => {
  let stopped = false, stays = false;
  const target = { matches: (what: string) => what.split(', ').includes(on) }, tap = { detail, target, preventDefault: () => { stays = true; }, stopPropagation: () => { stopped = true; } };
  await p.fire('box', 'onMouseDownCapture', tap);
  const keys = stays;
  await p.fire('box', 'onClickCapture', tap);
  assert.equal(keys, stopped, 'one that counts for nothing leaves the keys where they are');
  return !stopped;
};
const BOX = { key: 'box', className: 'composer', 'data-testid': 'box' }, box = (words: string) => createElement(StillBox, BOX, words);

test('a box that is written in takes no tap for 450 ms after it came or the page laid it elsewhere, whatever did, and shows it; its words changing hold nothing up, nor is a key held up', async () => {
  const p = await draw(list(box('half')));
  assert.deepEqual([await goesIn(p), await goesIn(p, 0), await goesIn(p, 1, 'textarea'), p.props('box').className], [false, true, true, 'composer arriving'], 'its field takes one: it starts nothing');
  await wait(460);
  await p.show(list(box('half a prompt')));
  assert.deepEqual([await goesIn(p), p.props('box').className], [true, 'composer'], 'written in');
  await p.show(list(ask('zero', 'b'), box('half a prompt')));
  assert.deepEqual([await goesIn(p), p.props('box').className], [false, 'composer arriving'], 'something came above it');
  await wait(460);
  assert.equal(await goesIn(p), true);
  await p.lay('box', { offsetTop: 40 }, false);
  assert.equal(await goesIn(p), false, 'found by the tap that came before the browser told');
  await wait(460);
  assert.equal(await goesIn(p), true);
  await p.close();
});

test('a box the owner scrolls by hand stands: also while the page grows under it, and right after the page moved it, whose pause that does not make longer; one the page scrolled because it got shorter moved', async () => {
  const p = await draw(list(box('half'), ask('one', 'a')));
  await p.lay('list', { scrollHeight: 900, clientHeight: 400 });
  await wait(460);
  await p.lay('list', { scrollTop: 300, scrollHeight: 960 });
  assert.equal(await goesIn(p), true);
  await p.lay('box', { offsetTop: 40 });
  await wait(300);
  await p.lay('list', { scrollTop: 200 });
  assert.equal(await goesIn(p), false);
  await wait(160);
  assert.equal(await goesIn(p), true, '450 ms from where the page laid it, wherever they scrolled since');
  // Scrolled to 200 of what was 560: now it ends at 100.
  await p.lay('list', { scrollHeight: 500 });
  assert.equal(await goesIn(p), false);
  await p.close();
});

test('a box that sticks to the screen\'s foot is told as laid elsewhere with each scroll of the owner\'s, and stands; where nothing was scrolled and it is elsewhere all the same, it moved', async () => {
  const p = await draw(list(createElement(StillBox, { ...BOX, style: { position: 'sticky' } }, 'half'), ask('one', 'a')));
  await p.lay('list', { scrollHeight: 900, clientHeight: 400 });
  await wait(460);
  // Up to where it stands by itself it comes along; from there on it goes with the page.
  await p.lay('list', { scrollTop: 150 }, false);
  await p.lay('box', { offsetTop: 100 });
  assert.equal(await goesIn(p), true, 'scrolled by hand');
  const screen = window as unknown as { visualViewport?: object };
  screen.visualViewport = { height: 0, offsetLeft: 0, offsetTop: 40, addEventListener: () => undefined, removeEventListener: () => undefined };
  try { assert.equal(await goesIn(p), true, 'a page that was pinched larger, moved by hand'); } finally { delete screen.visualViewport; }
  assert.equal(await goesIn(p), true);
  await p.lay('box', { offsetTop: 60 });
  assert.equal(await goesIn(p), false, 'what stood above it folded');
  await p.close();
});

test('a button in what sticks to the screen\'s foot stands as well while the owner scrolls the page; where nothing was scrolled and it is elsewhere all the same, it moved', async () => {
  const p = await draw(list(createElement(AnswerButton, { key: 'one', answers: 'a', style: { position: 'sticky' }, onClick: () => { taken.push('a'); }, 'data-testid': 'one' }, 'Remove')));
  await p.lay('list', { scrollHeight: 900, clientHeight: 400 });
  await wait(460);
  await p.lay('list', { scrollTop: 150 }, false);
  await p.lay('one', { offsetTop: 100 });
  assert.equal(await takes(p), true, 'scrolled by hand');
  await p.lay('one', { offsetTop: 60 });
  assert.equal(await takes(p), false, 'what stood above it folded');
  await p.close();
});

test('a page that springs back from past its end, as a phone\'s does after a flick, moved no box by itself; one that gets shorter meanwhile did', async () => {
  const p = await draw(list(box('half'), ask('one', 'a')));
  await p.lay('list', { scrollHeight: 900, clientHeight: 400 });
  // A browser that lets a page go past its end says where it is then too; this page of the test's cuts it there.
  let at = 0;
  Object.defineProperty(p.node('list') as object, 'scrollTop', { get: () => at, set: (v: number) => { at = v; } });
  await wait(460);
  for (const scrollTop of [470, 560, 520, 500, -60, 0]) { await p.lay('list', { scrollTop }); assert.equal(await goesIn(p), true, `at ${scrollTop} of 500`); }
  await p.lay('list', { scrollTop: 560 });
  await p.lay('list', { scrollTop: 440, scrollHeight: 840 });
  assert.equal(await goesIn(p), false);
  await p.close();
});
