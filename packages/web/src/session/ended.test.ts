// A session that ended: what stands there then takes no press that was meant for Stop (Ended.tsx). Its place: packages/e2e/tests/sessions.spec.ts.
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { ApiError, ui, wsManager } from '../data/index.ts';
import { calls, draw, hub, hubSocket, newPage, refusal, wait } from '../page.testkit.ts';
import { Remove, StartAgain } from './Ended.tsx';
import { fleet, session } from './lost.testkit.ts';

// The page of a session without its terminal, which needs a browser.
registerHooks({ load: (url, context, next) => (url.endsWith('/session/Terminal.tsx') ? { format: 'module', source: 'export const TerminalPane = () => null;', shortCircuit: true } : next(url, context)) });
const { SessionView } = await import('./SessionView.tsx');

for (const [says, id, button] of [
  ['«Remove from list»', 'forget-session', (did: () => void) => createElement(Remove, { s: { id: 's' } as SessionInfo, busy: false, onRemove: did })],
  ['H-10: «Start again»', 'start-again', (did: () => void) => createElement(StartAgain, { s: { id: 's' } as SessionInfo, busy: false, away: null, go: did })],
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

test('H-10: a «Start again» whose reply was lost is judged by the worker: one that runs by then was started, and nothing is said; one still ended was not, and that is said; the hub\'s own refusal is its word', async () => {
  const ended = session({ state: 'exited' }), said = () => ui.get().toasts.map((x) => [x.title, x.body]);
  let end: 'under way' | 'over' | Error = 'over';
  const go = (start: () => Promise<void>) => { end = 'under way'; void start().then(() => { end = 'over'; }, (e: Error) => { end = e; }); };
  newPage();
  const socket = hubSocket();
  await wait(10);
  wsManager.start();
  const p = await draw(createElement(StartAgain, { s: ended, busy: false, away: null, go }));
  await wait(1000);
  try {
    for (const lost of [new TypeError('Failed to fetch'), new ApiError(504, 'what became of this is not known', null)]) for (const runs of [true, false]) {
      for (const x of ui.get().toasts) ui.dismiss(x.id);
      await socket.opens(fleet(ended));
      hub.set('/api/sessions/s/start-again', () => { throw lost; });
      await p.tap('start-again');
      await socket.gone();
      await wait(3000);
      assert.deepEqual([said(), end, p.props('start-again').disabled], [[], 'over', true], 'not known yet: its page goes on, and this button waits');
      await socket.opens(fleet(runs ? session({ state: 'spawning' }) : ended));
      await wait(25_000);
      assert.equal(p.props('start-again').disabled, false);
      assert.deepEqual(said(), runs ? [] : [['It was not started again', 'No answer came back, and it is still ended: start it again.']], `${lost.message}, ${runs}`);
    }
    hub.set('/api/sessions/s/start-again', () => { throw new ApiError(409, 'a task is at work in its folder', null); });
    for (const x of ui.get().toasts) ui.dismiss(x.id);
    await p.tap('start-again');
    await wait(50);
    assert.deepEqual([said(), String(end), calls.at(-1)?.path, typeof calls.at(-1)?.body.mark], [[], 'Error: a task is at work in its folder', '/api/sessions/s/start-again', 'string'], 'it stands on the page of that worker');
    await p.close();
  } finally { wsManager.stop(); }
});

test('H-10: «Start again» can not be pressed while the worker\'s computer is away, and says which one that is', async () => {
  newPage();
  const p = await draw(createElement(StartAgain, { s: session({ state: 'exited' }), busy: false, away: 'desk', go: () => undefined }));
  assert.deepEqual([p.props('start-again').disabled, p.props('start-again').title], [true, 'desk is offline']);
  await p.close();
});

test('H-10: a «Start again» whose reply was lost is said to have done nothing only where the worker has ended still, once its computer can tell; one that the hub refused says why', async () => {
  newPage();
  const socket = hubSocket(), at = (state: string, online = true) => ({ ...fleet(session({ state })), nodes: [{ id: 'n', name: 'desk', online }] });
  await wait(10);
  hub.set('/api/sessions/s/events', () => ({ events: [] })); // its conversation
  wsManager.start();
  const p = await draw(createElement(SessionView, { id: 's' }));
  const said = () => [ui.get().toasts.map((x) => [x.tone, x.title, x.body]), p.text('ctl-error')];
  try {
    for (const lost of [new TypeError('Failed to fetch'), refusal('what became of this is not known: look at how it stands before you do it again', 504)]) for (const counted of [true, false]) {
      for (const x of ui.get().toasts) ui.dismiss(x.id);
      await socket.opens(at('exited'));
      await wait(1100);
      hub.set('/api/sessions/s/start-again', () => { throw lost; });
      await p.tap('start-again');
      await socket.gone();
      await wait(1100);
      // The hub is back before the worker's computer is, and lists what it had.
      await socket.opens(at('exited', false));
      await wait(10_000);
      assert.deepEqual(said(), [[], null], 'nobody can tell yet');
      await socket.opens(at(counted ? 'idle' : 'exited'));
      await wait(1000);
      if (!counted) assert.deepEqual([p.props('start-again').disabled, p.props('forget-session').disabled], [true, false], 'only that button waits');
      await wait(21_000);
      assert.deepEqual(said(), [counted ? [] : [['err', 'It was not started again', 'No answer came back, and it is still ended: start it again.']], null], `${lost.message}, ${counted}`);
    }
    assert.notEqual(p.props('start-again').disabled, true, 'it can be pressed again');
    for (const x of ui.get().toasts) ui.dismiss(x.id);
    hub.set('/api/sessions/s/start-again', () => { throw refusal('task 7 is working in that folder'); });
    await p.tap('start-again');
    await wait(100);
    assert.deepEqual(said(), [[], 'task 7 is working in that folder']);
    assert.equal(new Set(calls.filter((c) => c.path.endsWith('/start-again')).map((c) => c.body.mark)).size, 5);
  } finally { wsManager.stop(); await p.close(); }
});
