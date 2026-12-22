// The cleanup helpers of world.testkit.ts: every step of a cleanup runs, also past one that throws, and an error its
// cleanup throws never hides the one that failed the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeAll, closedAfter } from './world.testkit.ts';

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
