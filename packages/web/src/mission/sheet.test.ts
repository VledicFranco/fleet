// The room a phone's canvas leaves for the closed sheet: it follows how high the sheet is, but not with every question.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { draw, newPage, put } from '../page.testkit.ts';
import { rightRoom, sheetRoom, sheetWithin, useLacks, useSheet, type WordsRoom } from './sheet.ts';

beforeEach(newPage);

test('the canvas keeps clear of the sheet as high as it is, in steps, and does not come back while something waits', () => {
  assert.equal(sheetRoom(0, 131), 144);
  assert.equal(sheetRoom(144, 144), 144);
  assert.equal(sheetRoom(144, 241), 288, 'a longer question');
  assert.equal(sheetRoom(288, 131), 288, 'a shorter one after it moves nothing');
});

test('however high the sheet, some of the canvas is left; on a screen with no room to spare it takes nothing', () => {
  assert.equal(sheetWithin(288, 692), 288);
  assert.equal(sheetWithin(384, 488), 328);
  assert.equal(sheetWithin(240, 120), 0);
  // A sheet higher than that leaves: where a card still stands whole over it the canvas goes by the sheet itself, else by what it planned.
  assert.equal(sheetWithin(384, 482, 351), 351);
  assert.equal(sheetWithin(432, 482, 400), 322);
  assert.equal(sheetWithin(288, 692, 250), 288, 'lower than planned, it changes nothing');
});

test('a window whose height changes while the sheet grows: the page is drawn a few times and stands, and is not drawn until React gives it up', async () => {
  let drawn = 0, grew!: () => void, resized!: () => void;
  put('innerHeight', 801);
  put('ResizeObserver', class { constructor(told: () => void) { grew = told; } observe() { /* the test says when */ } disconnect() { /* gone */ } });
  const listen = globalThis.addEventListener;
  put('addEventListener', (what: string, fn: () => void) => { if (what === 'resize') resized = fn; });
  const sheet = { offsetHeight: 131 }, foot = { current: { querySelector: () => sheet } } as unknown as Parameters<typeof useSheet>[0];
  const Page = () => { drawn++; return createElement('p', { 'data-testid': 'room' }, useSheet(foot, true, true, 400)); };
  const p = await draw(createElement(Page));
  try {
    assert.equal(p.text('room'), '144');
    drawn = 0;
    // What the browser says of the sheet can wait; that the window has another height cannot (React goes by the event), and is drawn first.
    await act(async () => {
      sheet.offsetHeight = 241;
      grew();
      put('innerHeight', 804);
      put('event', { type: 'resize' });
      resized();
      put('event', undefined);
    });
    assert.equal(p.text('room'), '244', 'what the bars and the least of the canvas leave of 804');
    assert.ok(drawn < 8, `drawn ${drawn} times`);
  } finally { put('addEventListener', listen); await p.close(); }
});

test('at its right the canvas keeps clear of a panel or the open tray, and of the conversation beside those; where that is under the canvas, of the window\'s edge', () => {
  assert.equal(rightRoom(0, 0, 20), 20);
  assert.equal(rightRoom(0, 472, 20), 472);
  // A panel at the side of a low wide window, where the conversation is under the canvas: nothing of the map is under the panel.
  assert.equal(rightRoom(456, 0, 20), 476);
  assert.equal(rightRoom(456, 472, 20), 928);
});

test('the folded sheet tells what the question in it lacks; as another takes its place, what that one lacks over the conversation at the owner\'s own height, once, with the sheet laid by that for the measure alone', async () => {
  // A phone 844 high: the sheet has what the conversation under it leaves, from 80 px under the top to 14 px over the conversation. That is as high
  // as the page draws it (`drawn`), but for a measure the sheet is laid by something else for (`laid`).
  let drawn = 500, laid: number | null = null, filled!: () => void;
  const q = { key: 'card-a', need: 520 }, laidBy: string[] = [], told: Array<[number | null, boolean]> = [];
  const end = () => 844 - 14 - (laid ?? drawn);
  const button = { parentElement: null as unknown, getBoundingClientRect: () => ({ bottom: Math.max(80, end() - q.need) + q.need }) };
  const list = { scrollTop: 0, querySelector: () => ({ getAttribute: () => q.key }), querySelectorAll: () => [button], getBoundingClientRect: () => ({ bottom: end() }) };
  button.parentElement = list;
  const style = { setProperty: (name: string, to: string) => { laidBy.push(`${name}: ${to}`); laid = parseFloat(to); }, removeProperty: (name: string) => { laidBy.push(`${name}: its own`); laid = null; } };
  const foot = { current: { querySelector: () => list, style } } as unknown as Parameters<typeof useLacks>[0];
  put('ResizeObserver', class { observe() { /* the test says when */ } disconnect() { /* gone */ } });
  put('MutationObserver', class { constructor(fn: () => void) { filled = fn; } observe() { /* the test says when */ } disconnect() { /* gone */ } });
  const would: NonNullable<Parameters<typeof useLacks>[5]> = { current: null };
  const Page = ({ own }: { own: number | null }) => { useLacks(foot, true, true, own, (px, anew = false) => { told.push([px, anew]); }, would); return null; };
  /** Another question stands in the sheet: what the browser tells of its list before it paints. */
  const next = async (key: string, need: number) => { told.length = 0; laidBy.length = 0; q.key = key; q.need = need; await act(async () => { filled(); }); return told.map((x) => x.join(' ')); };
  const p = await draw(createElement(Page, { own: 500 }));
  try {
    assert.deepEqual(told, [[270, false]], 'the first: as the sheet stands');
    // The page gave way to it: her line alone.
    drawn = 88;
    assert.deepEqual(await next('card-a', 520), [], 'the same question, whole now: nothing');
    // Who opens the conversation under it asks first what it would lack over that: measured the same way, with nothing drawn and nothing told.
    assert.deepEqual([would.current?.(354), would.current?.(88), laidBy, told], [124, 0, ['--chat-foot: 354px', '--chat-foot: its own', '--chat-foot: 88px', '--chat-foot: its own'], []]);
    assert.deepEqual([await next('card-b', 520), laidBy], [['270 true'], ['--chat-foot: 500px', '--chat-foot: its own']], 'the next, as large: never «nothing waits» in between, which would draw the conversation open');
    assert.deepEqual(await next('card-c', 300), ['50 true'], 'one that needs less: what it lacks over the owner\'s height, where under her line it lacks nothing');
    assert.deepEqual(await next('card-d', 200), ['0 true'], 'one that is whole over the owner\'s height: told so, and the conversation is theirs again');
    // Beside the canvas, or where the conversation is the page, nothing is held back: what was is over, and the sheet is laid by nothing else.
    drawn = 500;
    await p.show(createElement(Page, { own: null }));
    assert.deepEqual([await next('card-e', 520), laidBy], [[' false', '270 false'], []]);
  } finally { await p.close(); }
  assert.equal(would.current, null, 'gone with the sheet');
});

test('under a decision card on the folded sheet her words over her line give way first, for its answers and, where they ask, for its question, and what the card lacks is counted over the conversation as it is then: again as the card, or a note under the bar, comes or goes; an answered card moves nothing, and a question of another kind asks nothing of them', async () => {
  /** How high the page drew the conversation: at first with a line of her words, which has yet to give way. */
  let drawn = 132, laid = drawn, looked!: () => void;
  // 630 px, and under its lowest answer the question's own edge of 2 px and the list's of 8.
  const q = { is: ['.decision', '.decision-card'], need: 630 }, told: Array<number | null> = [], watched: unknown[] = [], notes = {}, fits: boolean[] = [];
  const end = () => 844 - 14 - laid, button = { parentElement: null as unknown, getBoundingClientRect: () => ({ bottom: Math.max(80, end() - 10 - q.need) + q.need }) };
  const card = { getAttribute: () => 'card-a', matches: (what: string) => q.is.includes(what) };
  /** Its words are what its answers and the rest leave of the sheet, 520 px, and the question ends 80 px under their beginning, over the 12 px that fade. Read on by 30 px it is that much higher. */
  const inWords = { scrollTop: 30, getBoundingClientRect: () => ({ bottom: end() - 520 }) }, asked = { parentElement: inWords, getBoundingClientRect: () => ({ bottom: 80 + 80 - inWords.scrollTop }) };
  const list = { scrollTop: 0, querySelector: (what: string) => (what === '.decision-what' ? asked : what.includes(':not(.gone)') && q.is.includes('.gone') ? null : card), querySelectorAll: () => [button], getBoundingClientRect: () => ({ bottom: end() }) };
  button.parentElement = list;
  const foot = { current: { querySelector: () => list, style: { setProperty: (_: string, to: string) => { laid = parseFloat(to); }, removeProperty: () => { laid = drawn; } } } } as unknown as Parameters<typeof useLacks>[0];
  put('ResizeObserver', class { observe() { /* the test says when */ } disconnect() { /* gone */ } });
  put('MutationObserver', class { constructor(fn: () => void) { looked = fn; } observe(what: unknown) { watched.push(what); } disconnect() { /* gone */ } });
  const styles = globalThis.getComputedStyle;
  put('getComputedStyle', (e: unknown) => ({ paddingBottom: e === inWords ? '12px' : e === list ? '8px' : e === card ? '2px' : '0px', overflowY: 'visible' }));
  const page = document as unknown as { querySelector: (what: string) => unknown }, found = page.querySelector;
  page.querySelector = (what) => (what === '.hud-notes' ? notes : null);
  /** Her line with one line of her words, and without: which of the two the card leaves room for. */
  const words = { current: { lacks: null, fit: (drawing) => { fits.push(drawing); return words.current.lacks?.(132) ? 88 : 132; } } } as { current: WordsRoom };
  const Page = ({ closed = true }: { closed?: boolean }) => { useLacks(foot, true, closed, 88, (px) => { told.push(px); }, undefined, words); return null; };
  const p = await draw(createElement(Page));
  try {
    assert.deepEqual([fits, told, watched], [[true], [], [list, notes]], 'the words gave way, and over her line alone, as high as it is then and not as it was drawn before, the card lacks nothing');
    drawn = laid = 88;
    assert.deepEqual([words.current.lacks?.(88), words.current.lacks?.(132), words.current.lacks?.(232)], [0, 22, 122]);
    // With the question: over 150 px of the foot its last 12 px fade, however far the card's words are scrolled.
    q.need = 490;
    assert.deepEqual([130, 138, 150, 250].map((foot) => [words.current.lacks?.(foot), words.current.lacks?.(foot, true)]), [[0, 0], [0, 0], [0, 12], [0, 112]]);
    q.need = 630;
    await act(async () => { looked(); });
    assert.deepEqual(fits, [true, false], 'asked again as a note goes');
    q.is = ['.decision', '.decision-card', '.gone'];
    assert.equal(words.current.lacks?.(232), null, 'answered: it stays as it is');
    q.is = ['.decision', '.decision-permission'];
    assert.equal(words.current.lacks?.(232), 0, 'another kind of question leaves them the lines they have under it');
    await p.show(createElement(Page, { closed: false }));
    assert.deepEqual([words.current.lacks, fits.at(-1)], [null, true], 'with the tray opened they have all of theirs');
  } finally { page.querySelector = found; put('getComputedStyle', styles); await p.close(); }
});
