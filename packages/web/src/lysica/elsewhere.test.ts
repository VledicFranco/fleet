// What the line to Lysica leaves alone while the owner writes elsewhere: the keys, as a picture for her is there by then; and a Space of their sentence, which opens no microphone.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { ui } from '../data/index.ts';
import { followWriting } from '../kit/index.ts';
import { draw, happens, hub, microphone, newPage, wait } from '../page.testkit.ts';
import { Composer } from './Composer.tsx';
import { recorder } from './talk.ts';

microphone();
beforeEach(() => { recorder.cancel(); newPage(); });

const line = (key: string) => createElement(Composer, { key, away: false, busy: false, disabled: false, voice: true, manifest: null, onSend: async () => undefined, onStop: () => undefined, onError: () => undefined });
const page = document as unknown as { activeElement: unknown };
/** A field elsewhere on the page, in a place that says it is written in. */
const field = () => { const place = { matches: () => false, contains: () => true }; return { tagName: 'INPUT', isContentEditable: false, isConnected: true, hidden: false, matches: (what: string) => what.startsWith('input, '), closest: (what: string) => (what === '[data-writes]' ? place : null) }; };

test('a picture for her is there: her line gets the keys where nobody has them, and not from a field that is written in by then, nor beside one, nor over a dialog', async () => {
  const ends = followWriting(), body = page.activeElement;
  const by: Record<string, () => Promise<void>> = {
    nowhere: async () => {},
    'in a field': async () => { page.activeElement = field(); },
    'beside a field': async () => { await happens('keydown', { target: field(), key: 'a' }); },
    'in a dialog': async () => { ui.open({ kind: 'shortcuts' }); },
  };
  for (const [at, goes] of Object.entries(by)) {
    const p = await draw(line(at));
    let there = () => undefined as void, taken = 0;
    hub.set('/api/lysica/media', () => new Promise((is) => { there = () => is({ markdown: '![a](/a.png)' }); }));
    Object.assign(p.node('lys-input') as object, { focus: () => { taken++; } });
    await p.fire('lys-picture-field', 'onChange', { target: { files: [new File(['x'], 'a.png')] } });
    await goes();
    there();
    await wait(10);
    assert.deepEqual([p.props('lys-input').value, taken], ['![a](/a.png)\n', at === 'nowhere' ? 1 : 0], at);
    ui.close();
    page.activeElement = body;
    await happens('hashchange', {});
    await p.fire('lys-input', 'onChange', { target: { value: '' } });
    await p.close();
  }
  ends();
});

test('a Space in the middle of a sentence whose field just went opens no microphone; later it does', async () => {
  const ends = followWriting(), p = await draw(line('space')), other = field(), nobody = { matches: () => false, isContentEditable: false };
  const space = async () => { for (const what of ['keydown', 'keyup']) await happens(what, { code: 'Space', key: ' ', target: nobody, preventDefault: () => undefined }); };
  let opened = 0;
  const { start } = recorder;
  recorder.start = async () => { opened++; return false; };
  await happens('keydown', { target: other, key: 'a' });
  other.isConnected = false;
  await space();
  assert.equal(opened, 0);
  await wait(10_000);
  await space();
  assert.equal(opened, 1);
  recorder.start = start;
  await p.close();
  ends();
});
