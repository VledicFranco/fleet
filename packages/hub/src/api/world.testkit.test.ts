// The stand-in node of world.testkit.ts answers a handoff and a revive with the session asked for. Its cleanup helpers: every
// step of a cleanup runs, also past one that throws, and an error its cleanup throws never hides the one that failed the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeAll, closedAfter, world } from './world.testkit.ts';

test('a cleanup runs every step in order, also past those that throw, then throws what they threw', async () => {
  const ran: string[] = [];
  await closeAll(() => { ran.push('a'); }, async () => { ran.push('b'); }, () => undefined);
  assert.deepEqual(ran, ['a', 'b']);

  const one = new Error('the server would not close');
  await assert.rejects(closeAll(() => { ran.push('c'); throw one; }, async () => { ran.push('d'); }), (e: unknown) => e === one, 'one error, as itself');
  assert.deepEqual(ran, ['a', 'b', 'c', 'd'], 'the step after it ran');

  const [grants, db] = [new Error('the grants would not stop'), new Error('database is locked')];
  await assert.rejects(closeAll(() => { throw grants; }, async () => { throw db; }, () => { ran.push('e'); }), (e: unknown) => {
    assert.ok(e instanceof AggregateError);
    assert.deepEqual(e.errors, [grants, db]);
    assert.equal(e.message, '2 steps of a cleanup failed: the grants would not stop; database is locked');
    return true;
  });
  assert.deepEqual(ran, ['a', 'b', 'c', 'd', 'e'], 'the step after two that threw ran');
});

test('a step that failed throws its own error once it has closed what it opened, first when the closing failed too', async () => {
  const cause = new Error("the hub closed the stand-in node's link before its welcome (1008)");
  let closed = 0;
  assert.equal(await closedAfter(cause, () => { closed++; }), cause, 'the cause itself, when the closing went well');
  assert.equal(closed, 1);

  const locked = new Error('database is locked');
  const both = await closedAfter(cause, async () => { throw locked; });
  assert.ok(both instanceof AggregateError);
  assert.deepEqual(both.errors, [cause, locked], 'the cause first, then what the closing threw');
  assert.equal(both.message, "the hub closed the stand-in node's link before its welcome (1008) (and closing what it had opened failed too: database is locked)");
  const odd = await closedAfter('a string thrown', () => { throw 7; });
  assert.ok(odd instanceof AggregateError);
  assert.equal(odd.message, 'a string thrown (and closing what it had opened failed too: 7)');
});

test('a stand-in node answers a handoff and a revive as a computer does: with the session asked for as it last told of it, starting again, and with none for one it never told of', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { accounts: [{ id: 'a1', status: 'ready' }, { id: 'a2', status: 'ready' }] });
    const other = { ...w.hub.sessions.get('s-n1')!, id: 's-other', name: 'her own', cwd: '/other', role: 'supervisor' as const };
    n.send({ t: 'session', session: other });
    n.send({ t: 'session', session: { ...other, name: 'renamed', state: 'exited' } });
    n.session('busy', { cwd: '/moved' });
    await n.heard();
    const told = async (method: 'session.handoff' | 'session.revive', p: Record<string, unknown>) => { const s = await w.hub.rpc('n1', method, p as never) as typeof other; return [s.id, s.name, s.cwd, s.role, s.state, s.accountId]; };
    assert.deepEqual(await told('session.revive', { sessionId: 's-other' }), ['s-other', 'renamed', '/other', 'supervisor', 'spawning', 'a2']);
    assert.deepEqual(await told('session.handoff', { sessionId: 's-other', toAccountId: 'a1' }), ['s-other', 'renamed', '/other', 'supervisor', 'spawning', 'a1']);
    assert.deepEqual(await told('session.revive', { sessionId: 's-other' }), ['s-other', 'renamed', '/other', 'supervisor', 'spawning', 'a1'], 'it stays on the account it was moved to');
    assert.deepEqual(await told('session.handoff', { sessionId: 's-n1', toAccountId: 'a1' }), ['s-n1', 'w', '/moved', 'worker', 'spawning', 'a1']);
    await assert.rejects(told('session.revive', { sessionId: 's-none' }), /no session s-none/);
  } finally { await w.done(); }
});
