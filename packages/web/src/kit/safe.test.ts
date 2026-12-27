// What cannot be drawn takes only itself down (safe.tsx), and whoever counted on it being there hears so, and that it is tried again.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { draw, newPage } from '../page.testkit.ts';
import { Safe } from './safe.tsx';

test('a part that cannot be drawn is replaced by what the caller says, the rest stays, and the caller is told when it fails and when it is tried again', async (t) => {
  newPage();
  t.mock.method(console, 'error', () => undefined); // React and the boundary both say it there
  let broken = true;
  const Part = () => { if (broken) throw new Error('no such field'); return createElement('p', { 'data-testid': 'part' }, 'drawn'); };
  const told: boolean[] = [], tell = mock.fn((is: boolean) => { told.push(is); });
  const p = await draw(createElement('div', null,
    createElement('p', { 'data-testid': 'beside' }, 'beside it'),
    createElement(Safe, { name: 'the part', onFailed: tell, instead: (again: () => void) => createElement('button', { 'data-testid': 'again', onClick: again }, 'Try again'), children: createElement(Part) })));
  assert.deepEqual([p.text('part'), p.text('again'), p.text('beside'), told], [null, 'Try again', 'beside it', [true]]);
  // Another try that fails says so again; one that works is drawn.
  await p.tap('again');
  assert.deepEqual([p.text('part'), told], [null, [true, false, true]]);
  broken = false;
  await p.tap('again');
  assert.deepEqual([p.text('part'), p.text('again'), told], ['drawn', null, [true, false, true, false]]);
  await p.close();
});
