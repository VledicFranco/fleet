import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { flushUpdates, rpcAnswer } from './rpc.ts';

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

test('a send that throws during a flush strands no session: the one tried leaves the map, the others keep their timers', async () => {
  const fired: string[] = [];
  const timers = new Map([['a', setTimeout(() => fired.push('a'), 30)], ['b', setTimeout(() => fired.push('b'), 30)]]);
  assert.throws(() => flushUpdates(timers, (id) => ({ id } as SessionInfo), () => { throw new Error('link gone'); }), /link gone/);
  assert.deepEqual([...timers.keys()], ['b'], 'a left the map before its send; b was not reached');
  clearTimeout(timers.get('b'));
  const sent: string[] = [];
  const more = new Map([['c', setTimeout(() => {}, 30)]]);
  flushUpdates(more, (id) => ({ id } as SessionInfo), (m) => sent.push((m as { session: SessionInfo }).session.id));
  assert.deepEqual([sent, more.size], [['c'], 0]);
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(fired, [], 'a flushed timer never fires (no second send)');
});
