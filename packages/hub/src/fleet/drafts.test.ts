// What stands in a terminal's input box after the owner's keys: text, a paste or a recalled message fill it, Enter empties
// it. And what empties it without a key: Claude Code started anew, never a compaction or a prompt queued earlier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { SessionInfo } from '@fleet/protocol';
import { boxAfter, Drafts, readDraft, type Draft } from './drafts.ts';

const empty = { full: false, backslash: false };
const full = (data: string, from = empty) => boxAfter(data, from).full;

test('text, a paste and the keys that recall or suggest one fill the box; moving, and the terminal\'s own answers, do not', () => {
  for (const d of ['a', 'ñ', '1', '🦊', '\u001b[200~pasted\nwords\u001b[201~', '\u001b[Dx', '\u001b[A', '\u0012', '\t']) assert.equal(full(d), true, JSON.stringify(d));
  for (const d of ['\r', '\u001b', '\u001b[D', '\u001b[B', '\u001b[I', '\u001b[?1;2c', '\u001b[24;80R', '\u001b]11;rgb:0000/0000/0000\u001b\\', '\u0003', '\u007f', ' ', '\u001b[200~ \u001b[201~']) assert.equal(full(d), false, JSON.stringify(d));
});

test('Enter empties it, whatever comes after fills it again; a new line inside the message does not', () => {
  assert.equal(full('check the tests\r'), false);
  assert.equal(full('check the tests\rand tell the bui'), true, 'the first one went, the second stands there');
  assert.equal(full('\r', { full: true, backslash: false }), false);
  assert.equal(full('one\u001b\r'), true, 'Alt and Enter');
  assert.equal(full('one\\\r'), true, 'a backslash and Enter');
  assert.equal(full('\r', boxAfter('one\\', empty)), true, 'also when they come apart');
  assert.equal(full('one\\\r\r'), false);
  assert.equal(full('\u001b[200~two\rlines\u001b[201~'), true, 'an Enter inside a paste sends nothing');
});

/** Drafts over a map, with a session `her` on `n1` in `state`. */
function drafts() {
  const bus = new EventEmitter();
  const kept = new Map<string, Draft>();
  const at = { standby: false, broken: false };
  const her = { id: 'her', nodeId: 'n1', state: 'idle' } as SessionInfo;
  const check = () => { if (at.broken) throw new Error('database is locked'); };
  const d = new Drafts({ get: (k) => { check(); return kept.get(k) ?? null; }, set: (k, v) => { check(); kept.set(k, v); }, delete: (k) => { check(); kept.delete(k); } }, bus, { session: (id) => (id === 'her' ? her : undefined), standingBy: () => at.standby });
  const start = (source: string, nodeId = 'n1') => bus.emit('event', { kind: 'hook.SessionStart', sessionId: 'her', nodeId, data: { source } });
  return { d, bus, kept, at, her, start };
}

test('a queued message that goes in later, and a compaction, leave what stands in the box; a new start, and a removed session, do not', () => {
  const t = drafts();
  t.d.typed({ ...t.her, state: 'busy' }, 'check the tests');
  t.d.typed({ ...t.her, state: 'busy' }, '\r');
  assert.equal(t.d.has('her'), false);
  t.d.typed({ ...t.her, state: 'busy' }, 'and tell the bui');
  t.bus.emit('event', { kind: 'hook.UserPromptSubmit', sessionId: 'her', nodeId: 'n1', data: { prompt: 'check the tests' } });
  t.start('compact');
  t.start('resume', 'n2');
  assert.equal(t.d.has('her'), true, 'not the queued prompt, a compaction, nor another computer naming her session');
  t.start('resume');
  assert.equal(t.d.has('her'), false);
  t.d.typed(t.her, 'again');
  t.at.standby = true;
  t.start('resume');
  assert.equal(t.kept.size, 1, 'standing by, it leaves the file to the hub with the port');
  t.at.standby = false;
  t.bus.emit('session.removed', 'her');
  assert.equal(t.kept.size, 0);
});

test('the answer to a question is no message, with or without Enter', () => {
  const t = drafts();
  for (const state of ['gate', 'awaiting-permission'] as const) t.d.typed({ ...t.her, state }, '1');
  assert.equal(t.d.has('her'), false);
});

test('keys misread do not silence her for ever, and a file that cannot be written loses no key', () => {
  const t = drafts();
  t.kept.set('her', { at: Date.now() - 25 * 3600_000 });
  assert.equal(t.d.has('her'), false);
  t.at.broken = true;
  assert.doesNotThrow(() => t.d.typed(t.her, 'a'));
  assert.throws(() => readDraft(true), 'another shape reads as absent');
});
