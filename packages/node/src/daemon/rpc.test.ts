import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rpcAnswer } from './rpc.ts';

test('only the call decides the answer: a failing flush never turns a success into an error, and the flush runs first either way', async () => {
  const order: string[] = [];
  const errors: unknown[] = [];
  const ok = await rpcAnswer(7, async () => { order.push('call'); return { accepted: true }; }, () => { order.push('flush'); throw new Error('link gone'); }, (e) => errors.push(e));
  assert.deepEqual(ok, { t: 'rpc.result', id: 7, ok: true, result: { accepted: true } });
  assert.deepEqual(order, ['call', 'flush']);
  assert.equal(errors.length, 1, 'the flush failure is reported, not swallowed');
  const no = await rpcAnswer(8, async () => { throw new Error('no session s1'); }, () => { order.push('flush'); }, () => {});
  assert.deepEqual(no, { t: 'rpc.result', id: 8, ok: false, error: 'no session s1' });
  assert.equal(order.at(-1), 'flush');
});
