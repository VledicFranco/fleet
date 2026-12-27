// What became of her turn on a note, by her session's log (ADR-041): where it ended, where it broke off, what a restart or a move does to it, and which words are her answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS_NOTE, RESTART_NOTE, TASKS_NOTE } from '@fleet/protocol';
import type { LoggedTurn } from '../store/index.ts';
import { turnOn } from './turn.ts';

const NOTE = `${TASKS_NOTE.begins} 1 (note 1 on tasks):`;
type Step = Partial<LoggedTurn> & { kind: string };
const takes = (prompt: string, by: string | null = null): Step => ({ kind: 'hook.UserPromptSubmit', prompt, by });
const ends = (text = ''): Step => ({ kind: 'hook.Stop', text });
const error: Step = { kind: 'hook.StopFailure' }, starts: Step = { kind: 'session.started' }, restarted: Step = { kind: 'session.resumed' };
const goOn = takes(`${RESTART_NOTE.begins} and that cut your work off.`, 'system'), rotated = takes('continue', 'system'), asks = takes('What is the weather?', 'human');

/** How it went, and the words that count as her answer. */
const after = (...steps: Step[]) => {
  const { ended, broke, said } = turnOn([takes(NOTE, 'system'), ...steps].map((s, i) => ({ id: i + 1, at: '', prompt: null, by: null, text: null, fresh: false, ...s })));
  return [ended ? 'ended' : broke ? 'broke off' : 'open', said?.text ?? null];
};

test('her turn on a note: it ended, or broke off by an error or as another claude took the place of hers; interrupted it is open, and no other turn ends it', () => {
  assert.deepEqual(after(), ['open', null]);
  assert.deepEqual(after(ends('Task 1 is solved.')), ['ended', 'Task 1 is solved.']);
  assert.deepEqual(after(error), ['broke off', null]);
  assert.deepEqual(after(starts), ['broke off', null], 'she ended or was moved, and her claude was started again');
  for (const cut of [error, starts]) assert.deepEqual(after(cut, asks, ends('Sunny.')), ['broke off', null], 'she answered the owner, not the note');
  assert.deepEqual(after(ends('Task 1 is solved.'), starts, asks, ends('Sunny.')), ['ended', 'Task 1 is solved.']);
});

test('her turn on a note: Fleet has her go on with it on another account, and after a restart of her computer, which leaves it open as before; not where the conversation is gone', () => {
  assert.deepEqual(after(error, starts, rotated, ends('Task 1 is solved.')), ['ended', 'Task 1 is solved.']);
  assert.deepEqual(after(starts, restarted), ['open', null], 'cuts/ has her go on, or asks the owner');
  assert.deepEqual(after(starts, restarted, goOn, ends('Task 1 is solved.')), ['ended', 'Task 1 is solved.']);
  assert.deepEqual(after(error, starts, restarted), ['broke off', null], 'it had broken off before that');
  assert.deepEqual(after(starts, { ...restarted, fresh: true }), ['broke off', null]);
  assert.deepEqual(after(error, asks, error, starts, rotated, ends('Sunny.')), ['broke off', null], 'what the move cut was her turn on the owner\'s question, so that is what she goes on with');
  assert.deepEqual(after(error, asks, starts, restarted, goOn, ends('Sunny.')), ['broke off', null], 'a restart of her computer the same');
  assert.deepEqual(after(asks, error, starts, rotated, ends('Both are done.')), ['ended', null], 'asked while she was on the note: she goes on with both');
});

test('her words on a note: the first in words, and none once she was given anything else before she said a word; the note told twice by her computer is the same one', () => {
  assert.deepEqual(after(ends(' \n'), goOn, ends('The build is broken.'), ends('More.')), ['ended', 'The build is broken.']);
  for (const other of [asks, takes(`${EVENTS_NOTE.begins} 2`, 'system'), takes(`${TASKS_NOTE.begins} 1 (note 2 on tasks):`, 'system'), takes('typed in her terminal')]) assert.deepEqual(after(ends(), other, ends('Sunny.')), ['ended', null]);
  assert.deepEqual(after(takes(NOTE, 'system'), ends('Task 1 is solved.')), ['ended', 'Task 1 is solved.']);
});
