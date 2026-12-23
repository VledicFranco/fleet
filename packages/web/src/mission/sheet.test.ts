// The room a phone's canvas leaves for the closed sheet: it follows how high the sheet is, but not with every question.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { draw, newPage, put } from '../page.testkit.ts';
import { sheetRoom, sheetWithin, useSheet } from './sheet.ts';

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
