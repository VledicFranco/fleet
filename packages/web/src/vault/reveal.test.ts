// A secret shown on purpose stays shown: the second press of a double click on «Reveal» neither hides it nor copies it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { ui } from '../data/index.ts';
import { draw, hub, newPage, put, wait } from '../page.testkit.ts';
import { RevealDialog } from './Dialogs.tsx';

test('where «Reveal» was stands «Copy», which takes no press for a moment; «Hide» is where «Cancel» was', async () => {
  newPage();
  const copied: string[] = [];
  put('navigator', { clipboard: { writeText: async (v: string) => { copied.push(v); } } });
  hub.set('/api/vault/KEY/reveal', () => ({ value: 'not-a-secret' }));
  ui.open({ kind: 'vault-reveal', name: 'KEY' });
  const p = await draw(createElement(RevealDialog, { name: 'KEY' }));
  const order = () => p.text('vault-reveal-foot');
  assert.equal(order(), 'CancelReveal');
  await p.fire('vault-reveal-form', 'onSubmit', { preventDefault: () => undefined });
  assert.equal(p.props('vault-reveal-value').value, 'not-a-secret');
  assert.equal(order(), 'Hide Copy');
  await p.tap('vault-copy'); // the second press, 60 ms after the first
  await wait(250);
  await p.tap('vault-copy');
  assert.deepEqual([copied, p.props('vault-reveal-value').value, ui.get().dialog?.kind], [[], 'not-a-secret', 'vault-reveal']);
  await wait(300);
  await p.tap('vault-copy');
  assert.deepEqual(copied, ['not-a-secret']);
  await p.tap('vault-hide');
  assert.equal(ui.get().dialog, null);
  await p.close();
});
