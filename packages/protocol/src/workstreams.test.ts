import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workstream, WorkstreamEntry } from './index.ts';

const at = '2027-01-01T00:00:00.000Z';

test('the least a workstream and an entry hold reads, and so does one with fields of a newer release (ADR-016)', () => {
  const w = { id: 1, objective: 'Renew the passports', done: 'both are in the drawer', by: 'owner', createdAt: at, updatedAt: at };
  assert.deepEqual(Workstream.parse(w), w);
  assert.ok(Workstream.safeParse({ ...w, budget: { amount: 5 }, next: { step: 's', by: 'lysica', at, cost: 1 } }).success);
  const e = { at, kind: 'note', source: 'lysica', text: 'x' };
  assert.deepEqual(WorkstreamEntry.parse(e), e);
  assert.ok(WorkstreamEntry.safeParse({ ...e, weight: 2 }).success);
});

test('outside words are marked true or not at all, and a source is one of three', () => {
  const e = { at, kind: 'note', source: 'lysica', text: 'x' };
  assert.equal(WorkstreamEntry.safeParse({ ...e, outside: true }).success, true);
  assert.equal(WorkstreamEntry.safeParse({ ...e, outside: false }).success, false);
  assert.equal(WorkstreamEntry.safeParse({ ...e, source: 'a web page' }).success, false);
});
