// Her studio's box to paint one directly: where a letter goes after a press beside it is a browser's to show (e2e, keys-beside.spec.ts).
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { wsManager } from '../data/index.ts';
import { draw, hub, newPage } from '../page.testkit.ts';
import { Studio } from './Gallery.tsx';

beforeEach(() => { newPage(); hub.set('/api/lysica/media', () => ({ items: [] })); });
afterEach(() => wsManager.stop());

test('a press beside the studio\'s field leads the words to it only on a hub that can paint: on one without a key it is off for good, and a letter stays a shortcut', async () => {
  for (const gemini of [true, false]) {
    const p = await draw(createElement(Studio, { gemini, onError: (e) => assert.fail(e) }));
    assert.deepEqual([p.props('lys-paint-input').disabled, p.with('lys-studio', 'data-writes')], [!gemini, gemini ? 1 : 0]);
    await p.close();
  }
});
