// How the page is shared between the canvas and the conversation (split.ts): what a size may be in a window, what a drag
// and a key make of it, and what the canvas keeps clear.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capped, dragged, EDGE, first, keyed, LEAST, lowered, most, opened, room, short, SHORT, whole, within, narrow } from './split.ts';

test('the first size, before the owner chose one: a column of words in a wide window, two fifths of a narrower one but never a column too thin to read; on a phone her line alone, which a tap opens to two fifths of the window', () => {
  assert.deepEqual([first('side', 1440), first('side', 1000), first('side', 820), first('foot', 800)], [440, 400, 360, LEAST.foot]);
  assert.deepEqual([within('side', null, 1440), within('side', null, 820), within('foot', null, 800)], [440, 360, LEAST.foot], 'none chosen: the first, as the window gives it');
  assert.equal(within('side', null, 660), most('side', 660), 'where the window cannot give the first size, what it can');
  assert.ok(most('side', 660) < first('side', 660));
  assert.deepEqual([opened(800), opened(568), opened(330)], [336, SHORT, LEAST.foot], 'opened: two fifths, at least what holds the conversation, and in a window too low for that her line still');
  assert.deepEqual([opened(800, 500), opened(568, 500), opened(800, 100), opened(800, NaN), opened(330, 500)], [500, most('foot', 568), 336, 336, LEAST.foot], 'opened again: as high as it last stood open, as this window can give it; what is no height counts for nothing');
});

test('a size is held to the window: never less than her line needs, never more than leaves a zone of the canvas, and whole pixels', () => {
  // 1440 wide: the canvas keeps 400, where the open tray stands, and the two gaps beside the conversation.
  assert.deepEqual([most('side', 1440), most('foot', 800)], [1440 - 400 - 2 * EDGE, 800 - 170 - 64]);
  assert.deepEqual([within('side', 5000, 1440), within('side', 10, 1440), within('side', 500.4, 1440)], [1008, LEAST.side, 500]);
  assert.deepEqual([within('foot', 5000, 800), within('foot', 10, 800), within('foot', 300.6, 800)], [566, LEAST.foot, 301]);
  // A window too small for both: the conversation keeps its least, and the canvas pays for it.
  assert.deepEqual([most('side', 500), within('side', 400, 500), most('foot', 300), within('foot', 250, 300)], [LEAST.side, LEAST.side, LEAST.foot, LEAST.foot]);
});

test('a size the owner chose survives a smaller window and comes back in a larger one: what is kept is what was asked, not what a window gave', () => {
  const asked = 900;
  assert.equal(within('side', asked, 1440), 900);
  assert.equal(within('side', asked, 1000), 568, 'the smaller window gives what it can');
  assert.equal(within('side', asked, 1440), 900, 'and the larger one all of it again');
  assert.deepEqual([within('foot', 500, 800), within('foot', 500, 600), within('foot', 500, 800)], [500, 366, 500]);
});

test('a drag: the pointer is where the line is, counted from the right edge with its gap, or from the foot', () => {
  const win = { width: 1440, height: 900 };
  assert.deepEqual([dragged('side', { x: 1000, y: 5 }, win), dragged('foot', { x: 5, y: 500 }, win)], [1440 - 1000 - EDGE, 400]);
  assert.equal(within('side', dragged('side', { x: 1430, y: 0 }, win), 1440), LEAST.side, 'dragged past its least it stays there');
  assert.equal(within('side', dragged('side', { x: 0, y: 0 }, win), 1440), most('side', 1440), 'and past its most');
});

test('the keys on the line: the arrow that points at the canvas makes the conversation larger, the other smaller, Home and End its least and its most; any other key is not the line\'s', () => {
  assert.deepEqual([keyed('side', 'ArrowLeft', 440, 1440), keyed('side', 'ArrowRight', 440, 1440), keyed('side', 'Home', 440, 1440), keyed('side', 'End', 440, 1440)], [464, 416, LEAST.side, 1008]);
  assert.deepEqual([keyed('foot', 'ArrowUp', 400, 800), keyed('foot', 'ArrowDown', 400, 800), keyed('foot', 'Home', 400, 800), keyed('foot', 'End', 400, 800)], [424, 376, LEAST.foot, 566]);
  assert.deepEqual([keyed('side', 'ArrowUp', 440, 1440), keyed('side', 'ArrowDown', 440, 1440), keyed('foot', 'ArrowLeft', 300, 800), keyed('foot', 'ArrowRight', 300, 800), keyed('side', 'a', 440, 1440), keyed('side', 'Tab', 440, 1440)], Array(6).fill(null));
  assert.deepEqual([keyed('side', 'ArrowRight', LEAST.side, 1440), keyed('side', 'ArrowLeft', 1008, 1440), keyed('foot', 'ArrowDown', LEAST.foot, 800)], [LEAST.side, 1008, LEAST.foot], 'at an end a key leaves it there');
});

test('what the canvas keeps clear: the conversation and the gap at both its sides when it is at the right, its height when it is under the canvas, and nothing on the other side', () => {
  assert.deepEqual([room('side', 440), room('foot', 300)], [{ right: 440 + 2 * EDGE, bottom: 0 }, { right: 0, bottom: 300 }]);
});

test('under the canvas the conversation is whole or her line alone, never something between: dragged lower than holds it, it is her line; a key brings it back whole', () => {
  assert.deepEqual([short('foot', SHORT), short('foot', SHORT - 1), short('side', 100)], [false, true, false]);
  assert.deepEqual([within('foot', SHORT, 800), within('foot', SHORT - 1, 800), within('foot', 180, 800), within('foot', 0, 800)], [SHORT, LEAST.foot, LEAST.foot, LEAST.foot]);
  assert.equal(keyed('foot', 'ArrowDown', SHORT, 800), LEAST.foot, 'one step under the least that holds it');
  assert.equal(keyed('foot', 'ArrowUp', LEAST.foot, 800), SHORT, 'and one step up from her line');
  // A window too low for the conversation and a strip of the canvas: her line, whatever was chosen.
  assert.deepEqual([most('foot', 330), within('foot', null, 330), within('foot', 400, 330), keyed('foot', 'ArrowUp', LEAST.foot, 330)], [LEAST.foot, LEAST.foot, LEAST.foot, LEAST.foot]);
});

test('at its own address under the canvas it takes the whole window under the bar', () => {
  assert.deepEqual([whole(800), whole(330)], [800 - 64, 330 - 64]);
  assert.equal(whole(150), LEAST.foot, 'never less than her line');
});

test('the canvas is narrow on a phone and where the conversation beside it leaves it no more than a phone\'s width; under the canvas the window\'s width is its own', () => {
  assert.deepEqual([narrow('foot', 88, 390), narrow('foot', 400, 700), narrow('foot', 88, 844)], [true, true, false]);
  // Beside it: 800 - 360 - 32 = 408, 1001 - 400 - 32 = 569, 1180 - 440 - 32 = 708, and dragged wide at 1440.
  assert.deepEqual([narrow('side', 360, 800), narrow('side', 400, 1001), narrow('side', 440, 1180), narrow('side', 440, 1440), narrow('side', 724, 1440)], [true, true, false, false, true]);
});

test('what the browser kept that is no size (anything can write there) is as if none was chosen: never a width that is no number', () => {
  for (const kept of [Number.NaN, Infinity, 'wide', {}, [], true] as unknown as number[]) {
    assert.equal(within('side', kept, 1440), first('side', 1440), String(kept));
    assert.equal(within('foot', kept, 844), LEAST.foot, String(kept));
  }
  assert.equal(within('side', 500, 1440), 500);
});

test('under a folded question the conversation gives way to its answers: as high as that leaves, her line alone where that holds no conversation, and the cap only gets lower while something waits', () => {
  assert.deepEqual([capped(406, null), capped(300, 318), capped(318, 318)], [406, 300, 318], 'nothing asks for room, or it has what it asks');
  assert.deepEqual([capped(406, 318), capped(406, 318.6), capped(406, SHORT)], [318, 318, SHORT]);
  assert.deepEqual([capped(406, SHORT - 1), capped(280, 266), capped(LEAST.foot, 40), capped(406, -20)], [LEAST.foot, LEAST.foot, LEAST.foot, LEAST.foot], 'between her line and the least that holds the conversation there is nothing');
  // What the sheet lacks is taken from the height it was measured over: two answers at 360x640 leave 318 of 406, a third 266 of 280.
  assert.deepEqual([lowered(null, 406, 88), lowered(null, 280, 14), lowered(null, 406, 0), lowered(318, 318, 0)], [318, 266, null, 318]);
  assert.deepEqual([lowered(318, 318, 52), lowered(266, 88, 0), lowered(266, 406, 20)], [266, 266, 266], 'never higher again while it waits');
});

