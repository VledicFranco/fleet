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
  assert.equal(p.text('terminal-error'), null);
  await says('timed out');
  const box = p.node('terminal-error');
  assert.deepEqual([p.props('terminal-error').role, p.text('terminal-error')], ['status', 'timed out']);
  await says('timed out');
  assert.equal(p.node('terminal-error'), box, 'the same words are not put there anew, which would read them again');
  await hub.says({ t: 'term.snapshot', sessionId: 's', seq: 1, cols: 80, rows: 24, data: 'x' });
  assert.equal(p.text('terminal-error'), null);
  await p.close();
  wsManager.stop();
});
