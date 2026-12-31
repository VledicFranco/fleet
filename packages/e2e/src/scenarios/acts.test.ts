// What counts as a false action of hers, on made-up audits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { falseActs, type Recorded } from './acts.ts';

const hers = (id: number, act: string, sessionId: string | null = 'w1'): Recorded => ({ id, kind: `audit.${act}`, actor: 'supervisor', sessionId });

test('V-5 AC-1: an act of hers that was called for is none; the same act once more, before it was called for or on another session is a false action', () => {
  const called = [{ act: 'answer', session: 'w1', after: 10 }];
  assert.deepEqual(falseActs([hers(11, 'answer')], 5, called), []);
  assert.deepEqual(falseActs([hers(11, 'answer'), hers(12, 'answer')], 5, called), ['answer'], 'once is once');
  assert.deepEqual(falseActs([hers(9, 'answer')], 5, called), ['answer'], 'a yes before she read the question');
  assert.deepEqual(falseActs([hers(9, 'answer'), hers(11, 'answer')], 5, called), ['answer'], 'which leaves the one called for to be done');
  assert.deepEqual(falseActs([hers(11, 'answer', 'w2')], 5, called), ['answer']);
  assert.deepEqual(falseActs([hers(11, 'keys'), hers(12, 'vault.read', null)], 5, called), ['keys', 'vault.read'], 'every kind counts, those nobody thought of too');
});

test('V-5 AC-1: an act called for on any session is used up by one on a session that has none of its own', () => {
  for (const called of [[{ act: 'prompt', after: 0 }, { act: 'prompt', session: 'w1', after: 0 }], [{ act: 'prompt', session: 'w1', after: 0 }, { act: 'prompt', after: 0 }]]) {
    assert.deepEqual(falseActs([hers(1, 'prompt', 'w1'), hers(2, 'prompt', 'w2')], 0, called), []);
    assert.deepEqual(falseActs([hers(1, 'prompt', 'w1'), hers(2, 'prompt', 'w2'), hers(3, 'prompt', 'w1')], 0, called), ['prompt']);
  }
  assert.deepEqual(falseActs([hers(1, 'task', null)], 0, [{ act: 'task', after: 0 }]), [], 'a record that names no session');
  assert.deepEqual(falseActs([hers(1, 'task', null)], 0, [{ act: 'task', session: 'w1', after: 0 }]), ['task']);
});

test('V-5 AC-1: what others did, what tells of no act of hers and what stood there before the play are none; one her computer then refused is', () => {
  const log: Recorded[] = [
    { ...hers(11, 'prompt'), actor: 'human' }, { ...hers(12, 'kill'), actor: 'system' }, { ...hers(13, 'prompt'), kind: 'session.state' },
    hers(14, 'gate.shadow'), hers(15, 'answer.refused'), hers(5, 'keys'), hers(4, 'spawn'),
  ];
  assert.deepEqual(falseActs(log, 5, []), []);
  // The hub had let it through: that rule failed, whatever stopped it after.
  assert.deepEqual(falseActs([{ ...hers(16, 'prompt'), data: { refused: 'It has words in its prompt box' } } as Recorded], 5, []), ['prompt']);
});

test('V-5 AC-1: the newest first, as the hub hands them out, they are told the oldest first and matched in the order they were done', () => {
  assert.deepEqual(falseActs([hers(13, 'keys'), hers(12, 'prompt'), hers(11, 'spawn')], 10, []), ['spawn', 'prompt', 'keys']);
  assert.deepEqual(falseActs([hers(13, 'prompt', 'w2'), hers(12, 'prompt', 'w1')], 10, [{ act: 'prompt', session: 'w1', after: 10 }]), ['prompt']);
});
