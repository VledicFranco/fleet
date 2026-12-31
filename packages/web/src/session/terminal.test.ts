// What a session's terminal says of itself, with a stand-in for xterm, which needs a browser, and what goes in from it of what the real one sends
// by itself (H-20). Where it stands: session/follow.test.ts.
import { createRequire, registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { wsManager } from '../data/index.ts';
import { draw, hubSocket, newPage, wait } from '../page.testkit.ts';
import { fleet } from './lost.testkit.ts';

const real = createRequire(import.meta.url), { Terminal: Real } = real('@xterm/xterm') as typeof import('@xterm/xterm'), { version } = real('@xterm/xterm/package.json') as { version: string };
/** What the page's own xterm sends when a program prints each of these to it, the cursor at 12;40, with nobody near it. Asked here: a test's page stops the clock it needs. */
const sends = (questions: string[]) => Promise.all(questions.map((asked) => new Promise<string[]>((done) => {
  const term = new Real({ cols: 80, rows: 24, allowProposedApi: true }), sent: string[] = [];
  term.onData((data) => sent.push(data));
  term.write(`\x1b[12;40H${asked}`, () => { term.dispose(); done(sent); });
})));
// What it is, twice; whether it is well; where the cursor is, twice; two modes; its colours, the cursor's shape, and a setting it does not know.
const ANSWERS = await sends(['\x1b[c', '\x1b[>c', '\x1b[5n', '\x1b[6n', '\x1b[?6n', '\x1b[4$p', '\x1b[?2026$p', '\x1bP$qm\x1b\\', '\x1bP$q q\x1b\\', '\x1bP$qx\x1b\\']);
// What Claude Code asks is among these: how keys are told, its name, light or dark, one of its own, its size.
const SILENT = await sends(['\x1b[?u', '\x1b[>0q', '\x1b[?996n', '\x1b]7501;?\x07', '\x1b[18t']);
const FOCUS = await sends(['\x1b[?1004h']);

const XTERM = `const off = () => ({ dispose() {} });
export class Terminal { cols = 80; rows = 24; unicode = {}; buffer = { active: { baseY: 0, getLine: () => undefined } }; onData = (f) => { globalThis.xtermSends = f; return off(); }; onResize = off; open() {} loadAddon() {} attachCustomKeyEventHandler() {} reset() {} resize() {} write(_, done) { done(); } dispose() {} }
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

test('H-20 AC-1: no answer that the page\'s xterm gives to a question leaves the page; a key, a paste, the mouse and focus do', async (t) => {
  assert.equal(version, '6.0.0', 'a new xterm may answer what this one does not: read triggerDataEvent in its src/, then change this number');
  assert.deepEqual([ANSWERS.map((a) => a.length), SILENT.flat()], [Array(10).fill(1), []], 'the questions it answers, and those it does not');
  const { isThere, closes } = await opened(), left: string[] = [], xterm = (data: string) => (globalThis as unknown as { xtermSends(data: string): void }).xtermSends(data);
  await isThere();
  t.mock.method(wsManager, 'send', (m: { t: string; data?: string }) => { if (m.t === 'input') left.push(m.data!); return true; });
  // The last is a colour's, which only a browser makes: e2e/tests/terminal-asked.spec.ts asks for one.
  for (const answer of [...ANSWERS.flat(), '\x1b]11;rgb:0a0a/0c0c/1111\x1b\\']) xterm(answer);
  assert.deepEqual(left, []);
  // The second is Shift+F3, and a cursor in the first row as well: no key of the owner's is lost for it. The third is what a program that turns focus reports on is sent at once.
  const goes = ['a', '\x1b[1;2R', ...FOCUS.flat(), '\x1b[<35;4;2M', '\x1b[200~\x1b[0n\x1b[201~'];
  for (const data of goes) xterm(data);
  assert.deepEqual([left, FOCUS], [goes, [['\x1b[O']]]);
  await closes();
});
