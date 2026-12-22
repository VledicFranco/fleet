// The lens is a picture that says which way to look: at the edges inward, in the middle straight through (kit/lens.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lens, lensMap } from './lens.ts';

test('the map is drawn at the size of its bar, flat in the middle, its corners no rounder than half its height, and with no side below zero on one too small for a rim', () => {
  const bar = lensMap(560, 58, 30);
  assert.match(bar, /^<svg [^>]*width="560" height="58"/);
  assert.match(bar, /<rect x="13" y="13" width="534" height="32" rx="22\.5" fill="#800080"/);
  assert.doesNotMatch(lensMap(20, 20, 4), /"-/);
});

test('a browser that cannot bend a backdrop is left alone: no filter is set, and the blur stays', () => {
  const set: string[] = [];
  lens({ style: { setProperty: (k: string) => set.push(k) } } as unknown as HTMLElement);
  lens(null);
  assert.deepEqual(set, []);
});
