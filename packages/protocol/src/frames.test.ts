import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeTermFrame, decodeTermFrame, keysToData, bracketedPaste, NodeToHub, PROTOCOL_VERSION } from './index.ts';

test('term frame round-trips unicode + escape sequences', () => {
  const f = { sessionId: '234d4094-4a15-49f4-82f2-7ced2280f79b', seq: 123456789, data: '\x1b[38;2;215;119;87m▐▛███▛▌ ⏺ héllo\r\n' };
  const back = decodeTermFrame(encodeTermFrame(f));
  assert.deepEqual(back, f);
});

test('decode rejects garbage', () => {
  assert.equal(decodeTermFrame(new Uint8Array([9, 9, 9])), null);
});

test('keysToData maps names and passes literals through', () => {
  assert.equal(keysToData(['down', 'enter', '1']), '\x1b[B\r1');
  assert.equal(bracketedPaste('a\nb'), '\x1b[200~a\nb\x1b[201~');
  assert.equal(bracketedPaste('a\x1b[201~\r/exit\x9b201~'), '\x1b[200~a[201~\r/exit201~\x1b[201~', 'text that spells the end marker cannot leave the paste');
});

test('hello validates', () => {
  const r = NodeToHub.safeParse({ t: 'hello', protocol: PROTOCOL_VERSION, nodeId: 'n1', name: 'alpha', hostname: 'h', os: 'darwin', version: '0.1.0', claudeVersion: null, roots: ['/x'] });
  assert.ok(r.success);
});

test('chunkInput keeps small input whole and never splits a surrogate pair', async () => {
  const { chunkInput } = await import('./keys.ts');
  assert.deepEqual(chunkInput('abc'), ['abc']);
  const big = 'x'.repeat(9) + '😀' + 'y'.repeat(9);
  const parts = chunkInput(big, 10);
  assert.equal(parts.join(''), big);
  assert.ok(parts.every((p) => p.length <= 10));
  assert.ok(parts.every((p) => !/[\uD800-\uDBFF]$/.test(p)), 'no piece ends in a lone high surrogate');
  assert.equal(chunkInput('z'.repeat(100_000)).length, 4);
});
