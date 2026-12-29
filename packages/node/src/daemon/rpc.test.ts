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

test('session.submit waits for its turn unless the hub says `wait: false`; a hub from before it says nothing, and it waits', async () => {
  const { dispatchRpc } = await import('./rpc.ts');
  const asked: unknown[] = [];
  const session = { sealed: false, submit: async (_: string, only: unknown) => { asked.push(only); return { accepted: true }; } };
  const node = { session: () => session } as unknown as Parameters<typeof dispatchRpc>[0];
  for (const params of [{ wait: false }, { wait: true }, {}]) await dispatchRpc(node, 'session.submit', { sessionId: 's1', text: 'go', ...params });
  assert.deepEqual(asked, [{ wait: false, hers: false }, { wait: true, hers: false }, { wait: true, hers: false }]);
});

test('what Fleet types into a task\'s worker for the owner (`alone`), a retry or a brief, is typed as that; a hub from before it does not say it', async () => {
  const { dispatchRpc } = await import('./rpc.ts');
  const asked: unknown[] = [];
  const node = { session: () => ({ sealed: false, submit: async (_: string, only: unknown) => { asked.push(only); return { accepted: true }; } }) } as unknown as Parameters<typeof dispatchRpc>[0];
  for (const method of ['session.submit', 'session.note'] as const) await dispatchRpc(node, method, { sessionId: 's1', text: 'go', wait: false, alone: true });
  assert.deepEqual(asked, [{ wait: false, hers: false, alone: true }, { emptyBox: true, wait: false, hers: false, alone: true }]);
});

test('the owner\'s images go to a worker alone: the supervisor\'s session and a login refuse them, and an id that is no id reaches none (ADR-044)', async () => {
  const { dispatchRpc } = await import('./rpc.ts');
  const took: unknown[] = [], id = 'a'.repeat(32);
  const node = (role: string) => ({ session: () => ({ info: { role }, pictures: { piece: (p: { id: string }) => { took.push(p.id); return { got: 1, done: true }; } } }) }) as unknown as Parameters<typeof dispatchRpc>[0];
  const piece = (role: string, id: string) => dispatchRpc(node(role), 'session.picture', { sessionId: 's1', id, size: 1, from: 0, data: 'AA==' });
  for (const role of ['supervisor', 'login']) {
    await assert.rejects(piece(role, id), /only a worker takes images/);
    await assert.rejects(dispatchRpc(node(role), 'session.pictured', { sessionId: 's1', mark: 'm1', age: 0, text: 'look', pictures: [id] }), /only a worker takes images/);
  }
  await assert.rejects(piece('worker', '../../x'));
  await piece('worker', id);
  assert.deepEqual(took, [id]);
});

test('session.note goes only into an empty box; a task\'s brief says too that it is not to be waited for, and whose words it is (A-23)', async () => {
  const { dispatchRpc } = await import('./rpc.ts');
  const asked: unknown[] = [];
  const node = { session: () => ({ sealed: false, submit: async (_: string, only: unknown) => { asked.push(only); return { accepted: true }; } }) } as unknown as Parameters<typeof dispatchRpc>[0];
  for (const params of [{}, { wait: false }, { wait: false, by: 'supervisor' }]) await dispatchRpc(node, 'session.note', { sessionId: 's1', text: 'go', ...params });
  assert.deepEqual(asked, [{ emptyBox: true, wait: true, hers: false }, { emptyBox: true, wait: false, hers: false }, { emptyBox: true, wait: false, hers: true }]);
});

test('session.marked types a message once for its mark as session.submit types the owner\'s; without words it only asks; both say when it was first sent, by how long ago that was; a node that has no such method types nothing', async () => {
  const { dispatchRpc } = await import('./rpc.ts');
  const did: unknown[] = [], ago = (at: number) => Math.round((Date.now() - at) / 10_000);
  const session = { sealed: false, submit: async (...x: unknown[]) => { did.push(x); return { accepted: true }; }, marks: { once: (mark: string, at: number, type: () => unknown) => { did.push(mark, ago(at)); return type(); }, became: async (mark: string, at: number) => { did.push(`${mark}?`, ago(at)); return null; } } };
  const node = { session: () => session } as unknown as Parameters<typeof dispatchRpc>[0];
  assert.deepEqual([await dispatchRpc(node, 'session.marked', { sessionId: 's1', mark: 'm1', age: 0, text: 'go' }), await dispatchRpc(node, 'session.marked', { sessionId: 's1', mark: 'm1', age: 60_000 })], [{ accepted: true }, null]);
  assert.deepEqual(did, ['m1', 0, ['go'], 'm1?', 6]);
  for (const mark of ['', 'x'.repeat(65), undefined]) await assert.rejects(dispatchRpc(node, 'session.marked', { sessionId: 's1', mark, age: 0, text: 'go' }));
  for (const age of [-1, 'long', undefined]) await assert.rejects(dispatchRpc(node, 'session.marked', { sessionId: 's1', mark: 'm1', age, text: 'go' }));
  await assert.rejects(dispatchRpc(node, 'session.unheard' as never, { sessionId: 's1', text: 'go' }), /^Error: unknown method session\.unheard$/);
  assert.equal(did.length, 5);
});

test('A-23: the node looks at its screen first for keys and words that the hub says are the supervisor\'s, and for no others: the owner\'s, and those of a hub from before it, are typed at once', async () => {
  const { dispatchRpc } = await import('./rpc.ts');
  const did: unknown[] = [], q = { tool: 'Bash', summary: 'ls', at: 't1' };
  const session = {
    sealed: false, hers: { type: async (data: string, asked: unknown) => { did.push(['hers', data, asked]); } },
    write: (data: string, how: unknown) => { did.push(['typed', data, how]); }, submit: async (_: string, only: { hers?: boolean }) => { did.push(['submit', only.hers]); return { accepted: true }; },
  };
  const node = { session: () => session } as unknown as Parameters<typeof dispatchRpc>[0];
  for (const more of [{ by: 'supervisor', asked: q }, { by: 'supervisor' }, {}]) await dispatchRpc(node, 'session.input', { sessionId: 's1', data: '1', ...more });
  for (const more of [{ by: 'supervisor' }, {}]) await dispatchRpc(node, 'session.submit', { sessionId: 's1', text: 'go', ...more });
  assert.deepEqual(did, [['hers', '1', q], ['hers', '1', undefined], ['typed', '1', { human: true }], ['submit', true], ['submit', false]]);
  await assert.rejects(dispatchRpc(node, 'session.input', { sessionId: 's1', data: '1', by: 'somebody' }), 'nobody else is named there');
  assert.equal(did.length, 5);
});
