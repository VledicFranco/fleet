// The room a phone's canvas leaves for the closed sheet: it follows how high the sheet is, but not with every question.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sheetRoom, sheetWithin } from './sheet.ts';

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
