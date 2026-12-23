// A dialog and the press that opened it: the second half of a double click lands on the shade beside it, and closes nothing.
// And the word of what ended by itself, which comes over what the owner is doing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { ui } from '../data/index.ts';
import { draw, newPage, wait } from '../page.testkit.ts';
import { Modal, Toasts } from './index.ts';

test('a dialog that just opened is not closed by a press beside it; a moment later it is, and by its cross at any time', async () => {
  newPage();
  let closed = 0;
  const p = await draw(createElement(Modal, { title: 'Reveal', onClose: () => { closed++; }, testId: 'it', children: 'the words' }));
  const shade = (document.body as unknown as { children: Array<Record<string, unknown>> }).children[0];
  const beside = (target: object = shade) => act(async () => { (Object.entries(shade).find(([k]) => k.startsWith('__reactProps$'))![1] as { onMouseDown(e: object): void }).onMouseDown({ target, currentTarget: shade }); });
  await beside();
  await wait(250);
  await beside();
  assert.equal(closed, 0, 'at 0 and 250 ms: the double click that opened it');
  await p.tap('modal-close');
  assert.equal(closed, 1);
  await wait(250);
  await beside({});
  assert.equal(closed, 1, 'in it');
  await beside();
  assert.equal(closed, 2, 'beside it');
  await p.close();
});

test('«Open» on the word of what started takes no tap that was on its way to something else', async () => {
  newPage();
  let went = 0;
  const p = await draw(createElement(Toasts));
  await act(async () => ui.made('api started', () => { went++; }));
  await p.tap('toast-open');
  assert.deepEqual([went, p.text('toast')], [0, 'api startedOpen']);
  await wait(500);
  await p.tap('toast-open');
  assert.deepEqual([went, p.text('toast')], [1, null]);
  await p.close();
});
