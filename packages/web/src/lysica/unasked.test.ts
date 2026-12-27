// Which of her answers nobody asked for, so that the page neither says it aloud nor lays it over the canvas (E-12, ADR-032): by the prompts
// she took before it. What the page then does is pane.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent } from '@fleet/protocol';
import { EVENTS_NOTE, IDLE_NOTE, RESTART_NOTE } from '@fleet/protocol/browser';
import { threadFrom, unasked } from './chat.ts';

const ev = (id: number, kind: string, data: Record<string, unknown>) => ({ id, kind, data, at: '2026-12-12T00:00:00Z', sessionId: 'l' }) as FleetEvent;

test('E-12: her answer to the note about outside events is nobody\'s question also where a restart of her computer cut that turn, and the owner\'s where it cut theirs', () => {
  const events = `${EVENTS_NOTE.begins}\n1 outside event waits.\n${EVENTS_NOTE.ends}`, restart = `${RESTART_NOTE.begins} and that cut your work off.\nThen go on. ${RESTART_NOTE.ends}`;
  const quiet = (...prompts: Array<[string, string | null]>) => unasked(threadFrom([...prompts.map(([prompt, sentBy], i) => ev(i + 1, 'hook.UserPromptSubmit', { prompt, sentBy })), ev(20, 'hook.Stop', { lastMessage: 'Done.' })]), 20);
  assert.equal(quiet([events, 'system'], [restart, 'system']), true);
  assert.equal(quiet([events, 'system'], [restart, 'system'], [restart, 'system']), true, 'cut again');
  assert.equal(quiet(['build it', 'human'], [restart, 'system']), false);
  assert.equal(quiet([events, 'system'], ['and the docs?', 'human'], [restart, 'system']), false);
  assert.equal(quiet([events, 'system'], [restart, null]), false, 'by the hub\'s record of who sent it, never by its words');
  assert.equal(quiet([restart, 'system']), false, 'what came before is not known');
});

test('ADR-038: her answer to the note about workers that stand still is nobody\'s question either, and one that took the owner\'s words in is theirs', () => {
  const idle = `${IDLE_NOTE.begins}\n1 waits for your decision:\n- w1: idle\n${IDLE_NOTE.ends}`;
  const quiet = (prompt: string, sentBy: string) => unasked(threadFrom([ev(1, 'hook.UserPromptSubmit', { prompt, sentBy }), ev(2, 'hook.Stop', { lastMessage: 'Done.' })]), 2);
  assert.deepEqual([quiet(idle, 'system'), quiet(`${idle}\nand the docs?`, 'system'), quiet(idle, 'human')], [true, false, false]);
});
