// The owner's hand in the picture of a session's browser (W-2 AC-3): a place is a share of the page, a key is the
// page's by its name, a finger taps or scrolls, and a burst of moves is one per drawing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ViewInput } from '@fleet/protocol';
import { VIEW_TEXT_MAX } from '@fleet/protocol/browser';
import { Burst, buttonOf, Finger, Fingers, FIT, keyOf, LEAVE, placeOf, settled, spotIn, TAP_SLOP, textOf, wheelOf, ZOOM_MAX, zoomed } from './input.ts';

const BOX = { left: 100, top: 50, width: 640, height: 400 };

test('W-2 AC-3: a pointer is where it is as a share of the picture, at whatever size that is drawn, and never outside it', () => {
  assert.deepEqual(placeOf({ clientX: 100, clientY: 50 }, BOX), { x: 0, y: 0 });
  assert.deepEqual(placeOf({ clientX: 420, clientY: 150 }, BOX), { x: 0.5, y: 0.25 });
  assert.deepEqual(placeOf({ clientX: 740, clientY: 450 }, BOX), { x: 1, y: 1 });
  assert.deepEqual(placeOf({ clientX: 0, clientY: 9999 }, BOX), { x: 0, y: 1 }, 'a drag that left the picture stays at its edge');
  assert.deepEqual(placeOf({ clientX: 420, clientY: 150 }, { left: 100, top: 50, width: 0, height: 0 }), { x: 0, y: 0 }, 'a picture not laid out yet');
  assert.deepEqual([0, 1, 2, 3, 4].map(buttonOf), [0, 1, 2, 0, 0]);
});

test('W-2 AC-3: every key is the watched page\'s by its name, Esc and Tab too; only the key that leaves, and what is no key, are not', () => {
  for (const key of ['a', 'A', 'Enter', 'Escape', 'Tab', 'ArrowLeft', 'Backspace', ' ', 'Shift', 'Control', 'F5']) assert.equal(keyOf({ key }), key, key);
  assert.equal(keyOf({ key: LEAVE }), null, 'F6 leaves the picture, as it leaves a terminal');
  for (const key of ['', 'Unidentified', 'Process', 'Dead', 'x'.repeat(33)]) assert.equal(keyOf({ key }), null, key);
  assert.equal(keyOf({ key: 'a', isComposing: true }), null, 'a word a keyboard is still putting together');
  assert.equal(keyOf({ key: 'a', keyCode: 229 }), null);
});

test('text for the page goes in pieces the hub takes, and none is empty', () => {
  assert.deepEqual(textOf(''), []);
  assert.deepEqual(textOf('hello'), [{ k: 'text', text: 'hello' }]);
  const long = textOf('x'.repeat(VIEW_TEXT_MAX + 5));
  assert.deepEqual(long.map((t) => (t.k === 'text' ? t.text.length : 0)), [VIEW_TEXT_MAX, 5]);
});

test('a turn of the wheel is told in the page\'s pixels, whatever the mouse counts in, and within what the hub takes', () => {
  const at = { x: 0.5, y: 0.5 };
  assert.deepEqual(wheelOf({ deltaX: 0, deltaY: 120 }, at), { k: 'wheel', x: 0.5, y: 0.5, dx: 0, dy: 120 });
  assert.deepEqual(wheelOf({ deltaX: 0, deltaY: 3, deltaMode: 1 }, at), { k: 'wheel', x: 0.5, y: 0.5, dx: 0, dy: 48 });
  assert.deepEqual(wheelOf({ deltaX: -1e9, deltaY: 1e9 }, at), { k: 'wheel', x: 0.5, y: 0.5, dx: -10000, dy: 10000 });
});

test('W-2 AC-3: under a finger a tap is a click where it went down', () => {
  const f = new Finger();
  f.down({ clientX: 420, clientY: 150 }, 1000);
  assert.equal(f.move({ clientX: 423, clientY: 152 }, BOX, 2), null, 'a finger is never quite still');
  assert.deepEqual(f.up(BOX, 1200), [{ k: 'move', x: 0.5, y: 0.25 }, { k: 'down', x: 0.5, y: 0.25, button: 0 }, { k: 'up', x: 0.5, y: 0.25, button: 0 }]);
  assert.deepEqual(f.up(BOX, 1300), [], 'up once');
});

test('W-2 AC-3: under a finger a drag scrolls the page as far as the finger went, and clicks nothing', () => {
  const f = new Finger();
  f.down({ clientX: 420, clientY: 300 }, 0);
  // The picture is drawn at half the page's size: 40 px of the finger are 80 of the page, and the page goes up with it.
  assert.deepEqual(f.move({ clientX: 420, clientY: 260 }, BOX, 2), { k: 'wheel', x: 0.5, y: 0.625, dx: 0, dy: 80 });
  assert.deepEqual(f.move({ clientX: 410, clientY: 250 }, BOX, 2), { k: 'wheel', x: 0.5, y: 0.625, dx: 20, dy: 20 });
  assert.deepEqual(f.up(BOX, 100), []);
  // Held too long to be a tap: nothing either.
  f.down({ clientX: 420, clientY: 300 }, 0);
  assert.deepEqual(f.up(BOX, 5000), []);
  // Taken away by the browser.
  f.down({ clientX: 420, clientY: 300 }, 0);
  f.cancel();
  assert.deepEqual(f.up(BOX, 10), []);
  assert.equal(f.move({ clientX: 0, clientY: 0 }, BOX, 2), null);
});

test('W-2 AC-3: moves wait for the next drawing of the page, the newest alone; a press goes at once, after the move before it', () => {
  const b = new Burst(), move = (x: number): ViewInput => ({ k: 'move', x, y: 0 });
  assert.deepEqual([b.push(move(0.1)), b.push(move(0.2)), b.push(move(0.3))], [[], [], []]);
  assert.equal(b.waits, true);
  assert.deepEqual(b.flush(), [move(0.3)]);
  assert.equal(b.waits, false);
  assert.deepEqual(b.flush(), []);
  b.push(move(0.4));
  assert.deepEqual(b.push({ k: 'down', x: 0.4, y: 0, button: 0 }), [move(0.4), { k: 'down', x: 0.4, y: 0, button: 0 }], 'the page hears where the pointer is before it is pressed');
  assert.deepEqual(b.push({ k: 'key', down: true, key: 'a' }), [{ k: 'key', down: true, key: 'a' }]);
});

test('turns of the wheel between two drawings are one, summed', () => {
  const b = new Burst();
  b.push({ k: 'wheel', x: 0.1, y: 0.1, dx: 0, dy: 30 });
  b.push({ k: 'wheel', x: 0.2, y: 0.2, dx: 5, dy: 30 });
  b.push({ k: 'move', x: 0.2, y: 0.2 });
  assert.deepEqual(b.flush(), [{ k: 'move', x: 0.2, y: 0.2 }, { k: 'wheel', x: 0.2, y: 0.2, dx: 5, dy: 60 }]);
});

const MID = { x: 0.5, y: 0.5 };

test('W-2 AC-3: the picture is never smaller than its place, never past its largest, and never pulled off an edge of its place', () => {
  assert.deepEqual(settled({ z: 0.4, x: 0.3, y: -2 }), FIT, 'smaller than its place');
  assert.deepEqual(settled({ z: 1.04, x: -0.02, y: -0.02 }), FIT, 'next to its own size it is its own size');
  assert.deepEqual(settled({ z: 2, x: -0.5, y: -0.25 }), { z: 2, x: -0.5, y: -0.25 }, 'what holds is kept');
  assert.deepEqual(settled({ z: 2, x: 0.5, y: -7 }), { z: 2, x: 0, y: -1 }, 'its left edge at its place\'s, its lower edge at its place\'s');
  assert.deepEqual(settled({ z: 9, x: -1, y: -1 }), { z: ZOOM_MAX, x: -1, y: -1 });
  assert.deepEqual(settled({ z: Number.NaN, x: Number.NaN, y: Number.POSITIVE_INFINITY }), FIT, 'what is no number moves nothing');
  assert.deepEqual(settled({ z: 2, x: Number.NaN, y: -0.5 }), { z: 2, x: 0, y: -0.5 });
  // What lies over its lower edge (a button in its corner) gives it that much room to come up past it, and no other edge any.
  assert.deepEqual(settled({ z: 2, x: 0.5, y: -7 }, 0.125), { z: 2, x: 0, y: -1.125 });
  assert.deepEqual(settled({ z: 2, x: -7, y: 0.5 }, 0.125), { z: 2, x: -1, y: 0 });
});

test('W-2 AC-3: the picture grows around the spot it is held at, moves as far as that spot is moved, and is its own size again when made small', () => {
  assert.deepEqual(zoomed(FIT, 2, MID, MID), { z: 2, x: -0.5, y: -0.5 }, 'the middle stays in the middle');
  assert.deepEqual(zoomed(FIT, 2, { x: 0, y: 0 }, { x: 0, y: 0 }), { z: 2, x: 0, y: 0 }, 'a corner stays in its corner');
  assert.deepEqual(zoomed(FIT, 2, { x: 0.25, y: 0.75 }, { x: 0.25, y: 0.75 }), { z: 2, x: -0.25, y: -0.75 });
  const twice = { z: 2, x: -0.5, y: -0.5 };
  assert.deepEqual(zoomed(twice, 1, MID, { x: 0.75, y: 0.5 }), { z: 2, x: -0.25, y: -0.5 }, 'moved a quarter of its place to the right');
  assert.deepEqual(zoomed(twice, 1, MID, { x: 2, y: 0.5 }), { z: 2, x: 0, y: -0.5 }, 'no further than its edge');
  assert.deepEqual(zoomed(twice, 8, MID, MID), { z: ZOOM_MAX, x: -1.5, y: -1.5 }, 'no larger than its largest, around the same spot');
  assert.deepEqual(zoomed(twice, 0.5, MID, { x: 0.9, y: 0.1 }), FIT);
  assert.deepEqual(zoomed(twice, 1, MID, { x: 0.5, y: -3 }, 0.25), { z: 2, x: -0.5, y: -1.25 }, 'up past its lower edge by the room it is given');
});

test('W-2 AC-3: a drag scrolls the page as far as the finger went however small its steps, on a picture drawn larger too: what a step leaves over of a pixel is told with the next, and nothing is told of no pixel', () => {
  /** A finger that goes `far` px up the picture in steps of a third of a pixel: what the page was told, in all. */
  const dragged = (scale: number, far: number) => {
    const f = new Finger();
    f.down({ clientX: 300, clientY: 300 }, 0);
    let sum = 0, told = 0, nothing = 0;
    for (let k = 1; k <= far * 3; k++) {
      const ev = f.move({ clientX: 300, clientY: 300 - k / 3 }, BOX, scale);
      if (ev?.k !== 'wheel') continue;
      told++; sum += ev.dy;
      if (ev.dx === 0 && ev.dy === 0) nothing++;
    }
    return { sum, told, nothing };
  };
  // Two and a half times as large on a phone, 1.47 px of the page for each of the finger: 30 px of the finger are 44.1 of the page.
  const larger = dragged(1.47, 30);
  assert.ok(Math.abs(larger.sum - 44.1) < 1, `${larger.sum} px told of 44.1`);
  // Four times as large, 0.92: where each step alone rounds to nothing.
  const largest = dragged(0.92, 30);
  assert.ok(Math.abs(largest.sum - 27.6) < 1, `${largest.sum} px told of 27.6`);
  assert.ok(largest.told > 10, 'in many small turns, as the finger goes');
  assert.deepEqual([larger.nothing, largest.nothing], [0, 0], 'no turn of nothing is sent');
  // A finger that drifts a hair to the side tells of none: a plain nought, as every list of what was sent holds it.
  const f = new Finger();
  f.down({ clientX: 300, clientY: 300 }, 0);
  assert.deepEqual(f.move({ clientX: 300.2, clientY: 300 - TAP_SLOP }, BOX, 2), { k: 'wheel', x: 0.3125, y: 0.625, dx: 0, dy: 20 });
});

test('W-2 AC-3: a pointer is at the same spot of the picture\'s place by the box the picture is drawn in, at whatever size it stands there', () => {
  assert.deepEqual(spotIn({ clientX: 420, clientY: 150 }, BOX, FIT), { x: 0.5, y: 0.25 });
  // Twice as large around its middle: drawn from 320 px left of its place and 200 above it.
  const drawn = { left: -220, top: -150, width: 1280, height: 800 };
  assert.deepEqual(spotIn({ clientX: 420, clientY: 250 }, drawn, { z: 2, x: -0.5, y: -0.5 }), MID);
  assert.deepEqual(spotIn({ clientX: 100, clientY: 50 }, drawn, { z: 2, x: -0.5, y: -0.5 }), { x: 0, y: 0 });
  assert.deepEqual(spotIn({ clientX: 420, clientY: 250 }, { left: 0, top: 0, width: 0, height: 0 }, FIT), { x: 420, y: 250 }, 'a picture without a size divides nothing by nothing');
});

test('W-2 AC-3: two fingers make the picture larger as they spread and move it as they go; one alone, and a third, do not', () => {
  const f = new Fingers();
  assert.equal(f.down(1, { clientX: 260, clientY: 250 }, BOX, FIT, true), false, 'a finger alone');
  assert.equal(f.move(1, { clientX: 261, clientY: 250 }, BOX, FIT), null, 'one finger is the caller\'s');
  assert.equal(f.move(1, { clientX: 260, clientY: 250 }, BOX, FIT), null);
  assert.equal(f.down(2, { clientX: 580, clientY: 250 }, BOX, FIT, false), true, 'two hold the picture');
  // Twice as far apart around the same middle: twice as large, its middle where it was.
  assert.deepEqual(f.move(1, { clientX: 100, clientY: 250 }, BOX, FIT), { z: 1.5, x: -0.375, y: -0.25 }, 'one finger went: half again as far apart, and their middle went with it');
  assert.deepEqual(f.move(2, { clientX: 740, clientY: 250 }, BOX, FIT), { z: 2, x: -0.5, y: -0.5 });
  // The page has drawn it since: the same fingers, 80 px to the right, by the box it is drawn in now.
  const drawn = { left: -220, top: -150, width: 1280, height: 800 }, twice = { z: 2, x: -0.5, y: -0.5 };
  assert.equal(f.move(1, { clientX: 180, clientY: 250 }, drawn, twice)?.z, 1.75);
  assert.deepEqual(f.move(2, { clientX: 820, clientY: 250 }, drawn, twice), { z: 2, x: -0.375, y: -0.5 }, 'an eighth of its place to the right, as large as before');
  assert.equal(f.down(3, { clientX: 400, clientY: 100 }, drawn, twice, false), true, 'one too many is no finger alone either');
  assert.equal(f.move(3, { clientX: 10, clientY: 10 }, drawn, twice), null, 'a third finger is not counted');
  assert.deepEqual(f.move(2, { clientX: 820, clientY: 250 }, drawn, twice), { z: 2, x: -0.375, y: -0.5 }, 'and changed nothing');
  f.up(3);
  assert.deepEqual(f.move(2, { clientX: 820, clientY: 250 }, drawn, twice), { z: 2, x: -0.375, y: -0.5 }, 'nor did its going');
  f.up(2);
  assert.equal(f.move(1, { clientX: 300, clientY: 300 }, drawn, twice), null, 'the one that stays holds nothing');
  // Another joins the one that stayed: they hold the picture from where it stands now, without a jump.
  assert.equal(f.down(4, { clientX: 620, clientY: 300 }, drawn, twice, false), true);
  assert.deepEqual(f.move(4, { clientX: 620, clientY: 300 }, drawn, twice), twice);
  f.up(4);
  f.up(1);
  f.up(1);
  assert.equal(f.down(5, { clientX: 300, clientY: 300 }, BOX, FIT, true), false, 'all were up: a finger alone again');
  f.up(5);
  // A finger whose lifting never arrived is forgotten as the next one goes down alone, the first of its touch.
  const lost = new Fingers();
  lost.down(1, { clientX: 260, clientY: 250 }, BOX, FIT, true);
  assert.equal(lost.down(2, { clientX: 300, clientY: 250 }, BOX, FIT, true), false, 'a finger alone, not the second of two');
  assert.equal(lost.move(2, { clientX: 400, clientY: 250 }, BOX, FIT), null);
  // A finger that is not the first of its touch, yet alone on the picture: the other is down beside it. A pinch that
  // missed is no tap and no drag; with a second one on the picture the two hold it, up past its lower edge by the room given.
  const beside = new Fingers();
  assert.equal(beside.down(2, { clientX: 300, clientY: 250 }, BOX, FIT, false), true, 'no finger alone');
  assert.equal(beside.move(2, { clientX: 340, clientY: 250 }, BOX, FIT), null, 'and it holds nothing by itself');
  assert.equal(beside.down(3, { clientX: 500, clientY: 250 }, BOX, FIT, false), true);
  assert.deepEqual(beside.move(3, { clientX: 660, clientY: 250 }, BOX, FIT), { z: 2, x: -0.375, y: -0.5 });
  assert.deepEqual(beside.move(3, { clientX: 660, clientY: -2000 }, BOX, FIT, 0.25), { z: ZOOM_MAX, x: -1.375, y: -3.25 });
  // Two fingers at one spot are no distance to divide by.
  f.down(7, { clientX: 300, clientY: 300 }, BOX, FIT, true);
  f.down(8, { clientX: 300, clientY: 300 }, BOX, FIT, false);
  assert.deepEqual(f.move(8, { clientX: 302, clientY: 300 }, BOX, FIT), { z: 2, x: -0.3109375, y: -0.625 });
});
