// A session that ended: what stands there then takes no press that was meant for Stop (Ended.tsx). Its place: packages/e2e/tests/sessions.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { draw, newPage, wait } from '../page.testkit.ts';
import { Remove, StartAgain } from './Ended.tsx';

for (const [says, id, button] of [
  ['«Remove from list»', 'forget-session', (did: () => void) => createElement(Remove, { s: { id: 's' } as SessionInfo, busy: false, onRemove: did })],
  ['H-10: «Start again»', 'start-again', (did: () => void) => createElement(StartAgain, { busy: false, away: null, onStart: did })],
] as const) {
  test(`${says} takes no press for a second after it came, and one after that`, async () => {
    newPage();
    let did = 0;
    const p = await draw(button(() => { did++; }));
    for (let at = 0; at < 1000; at += 100) {
      assert.equal(p.props(id)['aria-disabled'], true, 'and looks it');
      await p.tap(id);
      assert.equal(did, 0, `a press ${at} ms after it came`);
      await wait(100);
    }
    await p.tap(id);
    assert.equal(did, 1);
    await p.close();
  });
}

test('H-10: «Start again» can not be pressed while the worker\'s computer is away, and says which one that is', async () => {
  newPage();
  const p = await draw(createElement(StartAgain, { busy: false, away: 'desk', onStart: () => undefined }));
  assert.deepEqual([p.props('start-again').disabled, p.props('start-again').title], [true, 'desk is offline']);
  await p.close();
});
