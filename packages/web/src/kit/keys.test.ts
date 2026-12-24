// Which keys write something: the others stay shortcuts, or the browser's. Where the letters go is a browser's to show (e2e, keys.spec.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composes, writes } from './keys.ts';

test('a letter, a sign, an accent that waits for its letter and what Option gives on a Mac write; Space, «/», the browser\'s own and what only moves do not', () => {
  const key = (k: string, held: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey', boolean>> = {}) => writes({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...held });
  for (const k of ['n', 'Ñ', '¿', '0', '+', '.', '?', '@', 'Dead']) assert.equal(key(k), true, k);
  assert.equal(key('@', { altKey: true }), true, 'Option and 2');
  for (const k of [' ', '/', 'Enter', 'Escape', 'Tab', 'ArrowUp', 'F6', 'Backspace', 'Shift', 'Process']) assert.equal(key(k), false, k);
  assert.deepEqual([key('c', { ctrlKey: true }), key('k', { metaKey: true }), key('d', { altKey: true })], [false, false, false]);
});

test('a key is the offered word\'s while a keyboard writes that word, and in Safari, which tells of it once the word is in, by its number alone', () => {
  assert.deepEqual([{ isComposing: true, keyCode: 13 }, { isComposing: true, keyCode: 229 }, { isComposing: false, keyCode: 229 }, { isComposing: false, keyCode: 13 }].map(composes), [true, true, true, false]);
});
