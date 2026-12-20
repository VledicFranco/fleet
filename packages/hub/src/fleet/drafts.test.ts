// What counts as the owner writing in a terminal: text, not the keys that move or confirm, nor what xterm answers by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { typesText } from './drafts.ts';

test('text is a message begun; keys that move or confirm, and the terminal\'s own answers, are not', () => {
  for (const text of ['a', 'ñ', '1', '\u001b[200~pasted words\u001b[201~', '\u001b[Dx']) assert.equal(typesText(text), true, JSON.stringify(text));
  for (const keys of ['\r', '\u001b', '\u001b[A', '\u001bOB', '\u001b[I', '\u001b[?1;2c', '\u001b[24;80R', '\u001b]11;rgb:0000/0000/0000\u001b\\', '\u0003', '\u007f', ' ']) assert.equal(typesText(keys), false, JSON.stringify(keys));
});
