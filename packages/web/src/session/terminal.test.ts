// What a session's terminal says of itself, with a stand-in for xterm, which needs a browser. Where it stands: session/follow.test.ts.
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { wsManager } from '../data/index.ts';
import { draw, hubSocket, newPage } from '../page.testkit.ts';
import { fleet } from './lost.testkit.ts';

const XTERM = `const off = () => ({ dispose() {} });
export class Terminal { cols = 80; rows = 24; unicode = {}; buffer = { active: { baseY: 0, getLine: () => undefined } }; onData = off; onResize = off; open() {} loadAddon() {} attachCustomKeyEventHandler() {} reset() {} resize() {} write(_, done) { done(); } dispose() {} }
export class FitAddon {} export class Unicode11Addon {} export class WebglAddon { onContextLoss() {} }`;
registerHooks({ resolve: (what, context, next) => (what.startsWith('@xterm/') ? { url: 'stand-in:xterm', shortCircuit: true } : next(what, context)), load: (url, context, next) => (url === 'stand-in:xterm' ? { format: 'module', source: XTERM, shortCircuit: true } : next(url, context)) });
Object.assign(location, { search: '' });
const { TerminalPane } = await import('./Terminal.tsx');

test('why a terminal is not there is told to a screen reader, once however often the same is said, and is gone as the terminal is there', async () => {
  newPage();
  const hub = hubSocket(), says = (message: string) => hub.says({ t: 'term.error', sessionId: 's', message });
  wsManager.start();
  await hub.opens(fleet());
  const p = await draw(createElement(TerminalPane, { sessionId: 's', cols: 80, rows: 24, ended: false, enterRef: { current: () => undefined } }));
  const box = p.node('terminal-error'), shows = () => [p.props('terminal-error').role, p.props('terminal-error').className, p.text('terminal-error')];
  assert.deepEqual(shows(), ['status', undefined, ''], 'there before it says anything, with nothing to be seen: a reader tells what changes in it, not what comes with it');
  await says('timed out');
  assert.deepEqual(shows(), ['status', 'error', 'timed out']);
  await says('timed out');
  assert.equal(p.node('terminal-error'), box, 'the same words are not put there anew, which would read them again');
  await hub.says({ t: 'term.snapshot', sessionId: 's', seq: 1, cols: 80, rows: 24, data: 'x' });
  assert.deepEqual(shows(), ['status', undefined, '']);
  assert.equal(p.node('terminal-error'), box);
  await p.close();
  wsManager.stop();
});
