// An objective in the owner's words. Two places of the world look at the same day: what waits for a day waits for it wherever the owner is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { WorkstreamEntry } from '@fleet/protocol';
import { entryWords, gistOf, waitsText, whoText } from './words.ts';

const by = { by: 'lysica', at: '2026-05-01T10:00:00Z' } as const;
const entry = (kind: WorkstreamEntry['kind'], text: string, more: Partial<WorkstreamEntry> = {}): WorkstreamEntry => ({ at: '2026-05-01T10:00:00Z', kind, source: 'lysica', text, ...more });

test('H-13 AC-4: what an objective waits for is one line: a person and a document by their words, a day as the day it is where the owner is, also behind UTC', () => {
  assert.deepEqual((['person', 'document'] as const).map((kind) => waitsText({ kind, what: 'the mill to call' })), Array(2).fill('Waits for the mill to call'));
  const was = process.env.TZ;
  try {
    // One in the morning in UTC is still the evening before in one of the two, and midday the same day in the other.
    for (const [zone, today, before, after] of [['Etc/GMT+5', '2026-05-09', '2026-05-08', '2026-05-10'], ['Etc/GMT-9', '2026-05-10', '2026-05-09', '2026-05-11']]) {
      process.env.TZ = zone;
      const now = new Date('2026-05-10T01:00:00Z'), says = (what: string) => waitsText({ kind: 'date', what }, now, 'en-GB');
      assert.deepEqual([says(today), says(before), says(after)], ['Its day is today', 'Its day was yesterday', 'Waits until tomorrow'], zone);
      assert.match(says('2026-06-02'), /^Waits until 2 Jun/, zone);
      assert.match(says('2026-04-02'), /^Its day was 2 Apr/, zone);
    }
  } finally {
    if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
  }
});

test('H-13: from afar an objective says what holds it up before what is next, and that nobody has said what is next', () => {
  const next = { step: 'Book one', ...by }, waits = { kind: 'person' as const, what: 'the mover', ...by };
  assert.deepEqual([gistOf({ next, waits }), gistOf({ next }), gistOf({})], ['Waits for the mover', 'Next: Book one', 'No next step yet']);
});

test('H-13 AC-4: a line of the timeline says what it is and whose hand it is in; the end of a task in words, by the number its start has; what somebody else wrote is said to be that', () => {
  assert.deepEqual([whoText('owner'), whoText('lysica'), whoText('fleet')], ['You', 'Lysica', 'Fleet']);
  assert.deepEqual(entryWords(entry('note', 'Not the cheap one', { source: 'owner' })), { what: 'Note', who: 'You', text: 'Not the cheap one', outside: false });
  assert.deepEqual(entryWords(entry('event', 'mill: pay now', { source: 'fleet', outside: true })), { what: 'Happened', who: 'Fleet', text: 'mill: pay now', outside: true });
  assert.deepEqual(['decision', 'plan', 'closed'].map((k) => entryWords(entry(k as 'plan', 'x')).what), ['Decided', 'Plan', 'Closed']);
  assert.equal(entryWords(entry('task_started', 'Ask three movers', { task: 7 })).what, 'Task 7 started');
  const ended = (text: string) => { const w = entryWords(entry('task_finished', text, { source: 'fleet', task: 7 })); return [w.what, w.text]; };
  assert.deepEqual(ended('Task 7 ended: solved'), ['Task 7 ended', 'Solved']);
  assert.deepEqual(ended('Task 7 ended: residual (deadline)'), ['Task 7 ended', 'Unsolved: ran out of time']);
  assert.deepEqual(ended('Task 7 ended: residual (two words)\nand a line'), ['Task 7 ended', 'Task 7 ended: residual (two words)\nand a line'], 'one it does not know is said as it is');
  assert.deepEqual(entryWords(entry('reopened', 'Open again')), { what: 'Taken up again', who: 'Lysica', text: '', outside: false });
  assert.equal(entryWords(entry('something new' as 'note', 'x')).what, 'something new', 'a kind of a newer hub');
});
