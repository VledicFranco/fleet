// The owner's hand in the picture of a session's browser (W-2 AC-3): a place is a share of the page, a key is the
// page's by its name, a finger taps or scrolls, and a burst of moves is one per drawing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ViewInput } from '@fleet/protocol';
import { VIEW_TEXT_MAX } from '@fleet/protocol/browser';
import { Burst, buttonOf, Finger, keyOf, LEAVE, placeOf, textOf, wheelOf } from './input.ts';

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
