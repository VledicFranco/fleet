// A session that ended: what stands there then takes no press that was meant for Stop (Ended.tsx). Its place: packages/e2e/tests/sessions.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { draw, newPage, wait } from '../page.testkit.ts';
import { Remove } from './Ended.tsx';

test('«Remove from list» takes no press for a second after it came, and one after that', async () => {
  newPage();
  let removed = 0;
  const p = await draw(createElement(Remove, { s: { id: 's' } as SessionInfo, busy: false, onRemove: () => { removed++; } }));
  for (let at = 0; at < 1000; at += 100) {
    assert.equal(p.props('forget-session')['aria-disabled'], true, 'and looks it');
    await p.tap('forget-session');
    assert.equal(removed, 0, `a press ${at} ms after it came`);
    await wait(100);
  }
  await p.tap('forget-session');
  assert.equal(removed, 1);
  await p.close();
});
