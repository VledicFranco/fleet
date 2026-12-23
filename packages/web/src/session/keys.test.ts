// The keys under a terminal: one that went nowhere is known to have, and none goes while the hub is away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { wsManager } from '../data/index.ts';
import { draw, hubSocket, newPage, wait } from '../page.testkit.ts';
import { KeyBar } from './KeyBar.tsx';

test('a key of the bar pressed as the hub dies is known to have gone nowhere, and the bar is off until the hub is back', async () => {
  newPage();
  const socket = hubSocket();
  await wait(10);
  wsManager.start();
  await socket.opens({});
  const p = await draw(createElement(KeyBar, { sessionId: 's' }));
  try {
    await p.tap('key-esc');
    await socket.says({ t: 'hub', hub: null });
    await wait(1500);
    assert.equal(wsManager.getState().keysLost, null);
    await socket.gone();
    await p.tap('key-1');
    assert.equal(wsManager.getState().keysLost, 's');
    await wait(1600);
    assert.equal(p.props('key-1').disabled, true);
    await wait(1000);
    await socket.opens({});
    assert.equal(p.props('key-1').disabled, false);
  } finally { wsManager.stop(); await p.close(); }
});
