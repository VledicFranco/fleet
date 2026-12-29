// What a session's terminal says of itself, with a stand-in for xterm, which needs a browser. Where it stands: session/follow.test.ts.
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { wsManager } from '../data/index.ts';
import { draw, hubSocket, newPage, wait } from '../page.testkit.ts';
import { fleet } from './lost.testkit.ts';

const XTERM = `const off = () => ({ dispose() {} });
export class Terminal { cols = 80; rows = 24; unicode = {}; buffer = { active: { baseY: 0, getLine: () => undefined } }; onData = off; onResize = off; open() {} loadAddon() {} attachCustomKeyEventHandler() {} reset() {} resize() {} write(_, done) { done(); } dispose() {} }
export class FitAddon {} export class Unicode11Addon {} export class WebglAddon { onContextLoss() {} }`;
registerHooks({ resolve: (what, context, next) => (what.startsWith('@xterm/') ? { url: 'stand-in:xterm', shortCircuit: true } : next(what, context)), load: (url, context, next) => (url === 'stand-in:xterm' ? { format: 'module', source: XTERM, shortCircuit: true } : next(url, context)) });
Object.assign(location, { search: '' });
const { TerminalPane } = await import('./Terminal.tsx');

/** The terminal of the session s, on a page whose hub is there. */
async function opened() {
  newPage();
  const hub = hubSocket();
  wsManager.start();
  await hub.opens(fleet());
  const p = await draw(createElement(TerminalPane, { sessionId: 's', cols: 80, rows: 24, ended: false, enterRef: { current: () => undefined } }));
  const says = (message: string, more: object = {}) => hub.says({ t: 'term.error', sessionId: 's', message, ...more });
  return { hub, p, says, isThere: () => hub.says({ t: 'term.snapshot', sessionId: 's', seq: 1, cols: 80, rows: 24, data: 'x' }), closes: async () => { await p.close(); wsManager.stop(); } };
}

test('why a terminal is not there is told to a screen reader, once however often the same is said, and is gone as the terminal is there', async () => {
  const { p, says, isThere, closes } = await opened();
  const box = p.node('terminal-error'), shows = () => [p.props('terminal-error').role, p.props('terminal-error').className, p.text('terminal-error')];
  assert.deepEqual(shows(), ['status', undefined, ''], 'there before it says anything, with nothing to be seen: a reader tells what changes in it, not what comes with it');
  await says('timed out');
  assert.deepEqual(shows(), ['status', 'error', 'timed out']);
  await says('timed out');
  assert.equal(p.node('terminal-error'), box, 'the same words are not put there anew, which would read them again');
  await isThere();
  assert.deepEqual(shows(), ['status', undefined, '']);
  assert.equal(p.node('terminal-error'), box);
  await closes();
});

test('that keys did not arrive goes as the next do, or the terminal is there anew, and not before it can be read; why there is no terminal stays', async () => {
  const { hub, p, says, isThere, closes } = await opened(), arrive = () => hub.says({ t: 'term.typed', sessionId: 's' });
  const shows = () => [p.text('terminal-error'), p.text('keys-error')], LOST = 'Some keys may not have arrived: node offline';
  assert.deepEqual([p.props('keys-error').role, ...shows()], ['status', '', '']);
  await says('timed out');
  await says('node offline', { keys: true });
  assert.deepEqual(shows(), ['timed out', LOST]);
  await wait(60_000);
  assert.deepEqual(shows(), ['timed out', LOST], 'true until something arrives');
  await arrive();
  await wait(20);
  assert.deepEqual(shows(), ['timed out', '']);
  await isThere();
  await says('node offline', { keys: true });
  await wait(1000);
  await arrive();
  await wait(3000);
  assert.deepEqual(shows(), ['', LOST], 'the owner types on, and has yet to read it');
  await wait(1100);
  assert.deepEqual(shows(), ['', '']);
  await says('node offline', { keys: true });
  await arrive();
  await wait(4000);
  await says('node offline', { keys: true });
  await wait(4000);
  assert.deepEqual(shows(), ['', LOST], 'others did not arrive since');
  await isThere();
  await wait(1100);
  assert.deepEqual(shows(), ['', '']);
  await closes();
});

test('a hub from before this says of no error that it is one of keys: it stands until the terminal is there, as it did', async () => {
  const { p, says, isThere, closes } = await opened();
  await isThere();
  await says('node offline');
  await wait(60_000);
  assert.deepEqual([p.text('terminal-error'), p.text('keys-error')], ['node offline', '']);
  await isThere();
  assert.equal(p.text('terminal-error'), '');
  await closes();
});
