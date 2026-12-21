import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS, bracketedPaste, typedKeys } from './keys.ts';

test('what xterm sends by itself is no key: focus, the mouse, its answers to the program; what somebody typed stays, around them too', () => {
  // As 2.1.353 asks for them (docs/spikes/tui-web/results/2026-12-20-box-windows, run2.jsonl): any-motion SGR mouse reports and focus reports.
  for (const report of ['\u001b[I', '\u001b[O', '\u001b[<35;40;12M', '\u001b[<0;3;4M\u001b[<0;3;4m', '\u001b[<64;10;5M', '\u001b[12;40R', '\u001b[?1;2c', '\u001b[>0;276;0c', '\u001b[?2026;2$y', '\u001b]11;rgb:1e1e/1e1e/1e1e\u001b\\', '\u001b]10;rgb:ffff/ffff/ffff\u0007']) {
    assert.equal(typedKeys(report), '', JSON.stringify(report));
  }
  for (const keys of ['h', 'stop, use the other bran', KEYS.enter, KEYS.esc, KEYS.up, KEYS['shift-tab'], KEYS.backspace, bracketedPaste('Book the window seats')]) assert.equal(typedKeys(keys), keys, JSON.stringify(keys));
  assert.equal(typedKeys('\u001b[<35;40;12Mx\u001b[O'), 'x');
});
