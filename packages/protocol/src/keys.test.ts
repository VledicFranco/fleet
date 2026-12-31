import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS, bracketedPaste, isTerminalAnswer, typedKeys } from './keys.ts';

test('what xterm sends by itself is no key: focus, the mouse, its answers to the program; what somebody typed stays, around them too', () => {
  // As 2.1.353 asks for them (docs/spikes/tui-web/results/2026-12-20-box-windows, run2.jsonl): any-motion SGR mouse reports and focus reports.
  for (const report of ['\u001b[I', '\u001b[O', '\u001b[<35;40;12M', '\u001b[<0;3;4M\u001b[<0;3;4m', '\u001b[<64;10;5M', '\u001b[12;40R', '\u001b[?1;2c', '\u001b[>0;276;0c', '\u001b[?2026;2$y', '\u001b]11;rgb:1e1e/1e1e/1e1e\u001b\\', '\u001b]10;rgb:ffff/ffff/ffff\u0007']) {
    assert.equal(typedKeys(report), '', JSON.stringify(report));
  }
  for (const keys of ['h', 'stop, use the other bran', KEYS.enter, KEYS.esc, KEYS.up, KEYS['shift-tab'], KEYS.backspace, bracketedPaste('Book the window seats')]) assert.equal(typedKeys(keys), keys, JSON.stringify(keys));
  assert.equal(typedKeys('\u001b[<35;40;12Mx\u001b[O'), 'x');
});

test('H-20 AC-1: an answer is told from a key, a paste, the mouse, focus and F3', () => {
  // As xterm 6.0.0 gives them (web/src/session/terminal.test.ts asks it), a cursor in the first row outside F3's columns and one asked for with a ?, and sizes, which it gives only where they are turned on.
  for (const answer of ['\u001b[?1;2c', '\u001b[>0;276;0c', '\u001b[0n', '\u001b[12;40R', '\u001b[1;1R', '\u001b[1;17R', '\u001b[?1;2R', '\u001b[4;2$y', '\u001b[?2026;2$y', '\u001b[8;24;80t', '\u001bP1$r0m\u001b\\', '\u001bP0$r\u001b\\', '\u001b]4;1;rgb:cccc/0000/0000\u001b\\', '\u001b]11;rgb:1e1e/1e1e/1e1e\u0007']) {
    assert.deepEqual([isTerminalAnswer(answer), typedKeys(answer)], [true, ''], JSON.stringify(answer));
  }
  const f3 = Array.from({ length: 15 }, (_, i) => `\u001b[1;${i + 2}R`), paste = bracketedPaste('a').replace('a', '\u001b[0n');
  for (const other of [...Object.values(KEYS), ...f3, '', 'c', '\u001bOR', '\u001b[1;5C', '\u001b[3~', '\u001b]', '\u001bP', paste, 'a\u001b[0n', '\u001b[0na', '\u001b[I', '\u001b[O', '\u001b[<35;4;2M', '\u001b[<0;3;4m']) assert.equal(isTerminalAnswer(other), false, JSON.stringify(other));
});
