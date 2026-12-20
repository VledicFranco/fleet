// When a session's input box may hold a message the owner has not sent: from their first key until a message goes in
// after an Enter. Every case here that leaves it «may hold» is one where a note of Fleet's would go in with their words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { SessionInfo } from '@fleet/protocol';
import { Drafts, readDraft, type Draft } from './drafts.ts';

/** Drafts over a map, with a session `her` on `n1`. */
function drafts(state: SessionInfo['state'] = 'idle') {
  const bus = new EventEmitter();
  const kept = new Map<string, Draft>();
  const at = { standby: false, broken: false };
  const her = { id: 'her', nodeId: 'n1', state } as SessionInfo;
  const check = () => { if (at.broken) throw new Error('database is locked'); };
  const d = new Drafts({ get: (k) => { check(); return kept.get(k) ?? null; }, set: (k, v) => { check(); kept.set(k, v); }, delete: (k) => { check(); kept.delete(k); } }, bus, { session: (id) => (id === 'her' ? her : undefined), standingBy: () => at.standby });
  const hook = (kind: string, data = {}, nodeId = 'n1') => bus.emit('event', { kind: `hook.${kind}`, sessionId: 'her', nodeId, data });
  return { d, bus, kept, at, her, hook, type: (...keys: string[]) => { for (const k of keys) d.typed(her, k); }, has: () => d.has('her') };
}
/** Whether the box may hold a message after these keys and one message that went in. */
const left = (...keys: string[]) => { const t = drafts(); t.type(...keys); t.hook('UserPromptSubmit'); return t.has(); };

test('a key begins a message, and one that goes in after Enter ends it; what the terminal says by itself is no key', () => {
  const t = drafts();
  t.type('\u001b[I', '\u001b[O', '\u001b[?1;2c', '\u001b[24;80R', '\u001b[?997;1n', '\u001b[<64;10;5M', '\u001b[?2026;2$y', '\u001b[>0;276;0c', '\u001b]11;rgb:0000/0000/0000\u001b\\');
  assert.equal(t.has(), false);
  t.type('check the tests');
  assert.equal(t.has(), true);
  t.type('\r');
  assert.equal(t.has(), true, 'Enter alone proves nothing');
  t.hook('UserPromptSubmit');
  assert.equal(t.has(), false);
  assert.equal(left('check the tests\r'), false, 'in one piece too');
});

test('Enter that picks an old message to write again leaves it in the box', () => {
  for (const keys of [['\u001b', '\u001b', '\r', '\r'], ['\u0012', 'deploy', '\r'], ['\u0013'], ['\u001f'], ['\u001b[A']]) {
    const t = drafts();
    t.type(...keys);
    t.hook('Stop');
    assert.equal(t.has(), true, JSON.stringify(keys));
  }
});

test('a prompt the hub typed took whatever stood in the box with it, unless a key came meanwhile', () => {
  const t = drafts();
  t.type('\u001b'); // the page's key bar: interrupt her
  t.d.sending('her')({ accepted: true });
  assert.equal(t.has(), false);
  t.type('half');
  const wentIn = t.d.sending('her');
  t.type(' a message');
  wentIn({ accepted: true });
  assert.equal(t.has(), true);
});

test('half a message that a prompt of the hub\'s was sent behind is gone once a prompt goes in, unless the owner wrote on', () => {
  for (const [key, left] of [['', false], ['more', true]] as const) {
    const t = drafts('busy');
    t.type('half a message');
    const answer = t.d.sending('her');
    if (key) t.type(key);
    answer({ accepted: false, queued: true });
    assert.equal(t.has(), true, 'it waits in her queue');
    t.hook('UserPromptSubmit');
    assert.equal(t.has(), left);
  }
});

test('a prompt the hub typed whose Enter waits for a question stands in the box until one goes in, or Claude Code starts anew', () => {
  for (const [kind, data] of [['UserPromptSubmit', {}], ['SessionStart', { source: 'clear' }]] as const) {
    const t = drafts('busy');
    t.hook('PermissionRequest');
    t.d.sending('her')({ accepted: false, queued: true });
    assert.equal(t.has(), true);
    t.hook('Stop');
    t.hook('PostToolUse');
    assert.equal(t.has(), true);
    t.hook(kind, data);
    assert.equal(t.has(), false, kind);
  }
  const t = drafts();
  t.hook('PermissionRequest');
  t.at.standby = true;
  t.d.sending('her')({ accepted: false, queued: true });
  assert.equal(t.kept.size, 0, 'standing by, the file is the new hub\'s');
  // At work Claude Code has it in a queue of its own, and a command (/compact) is no prompt: the box is empty.
  for (const r of [{ accepted: false, queued: true }, { accepted: false }] as const) { const b = drafts('busy'); b.d.sending('her')(r); assert.equal(b.has(), false); }
});

test('what the owner began to write while the hub\'s prompt was on its way is not taken for sent when that prompt goes in', () => {
  for (const asked of [false, true]) {
    const t = drafts('busy');
    const answer = t.d.sending('her');
    t.type('and delete the old bra');
    if (asked) t.hook('PermissionRequest');
    answer({ accepted: false, queued: true });
    t.hook('UserPromptSubmit');
    assert.equal(t.has(), true);
  }
});

test('idle, she takes a message at once: a background agent\'s report a while after Enter is not it', (c) => {
  c.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const t = drafts();
  t.type('\u001b', '\u001b', '\r', '\r');
  c.mock.timers.tick(60_000);
  t.hook('UserPromptSubmit');
  assert.equal(t.has(), true, 'the old message is back in the box');
  const busy = drafts('busy');
  busy.type('next', '\r');
  c.mock.timers.tick(60_000);
  busy.hook('UserPromptSubmit');
  assert.equal(busy.has(), false, 'at work, it was queued');
});

test('an Enter that makes a new line, or stands inside a paste, sends nothing', () => {
  assert.equal(left('one\u001b\r'), true, 'Alt and Enter');
  assert.equal(left('one\\\r'), true, 'a backslash and Enter');
  assert.equal(left('one\\', '\r'), true, 'also when they come apart');
  assert.equal(left('one\\\r', '\r'), false);
  assert.equal(left('one', '\u001b', '\r'), false, 'Escape, then Enter, is no Alt and Enter');
  assert.equal(left('\u001b[200~a long log\r', 'its second half\r\u001b[201~'), true, 'a paste the page sent in two');
});

test('a message queued earlier that goes in, a compaction and another computer leave what stands in the box', () => {
  const t = drafts('busy');
  t.type('check the tests', '\r', 'and tell the bui');
  t.hook('UserPromptSubmit', { prompt: 'check the tests' });
  t.hook('SessionStart', { source: 'compact' });
  t.hook('SessionStart', { source: 'resume' }, 'n2');
  assert.equal(t.has(), true);
  t.hook('SessionStart', { source: 'resume' });
  assert.equal(t.has(), false, 'started anew, its box is empty');
});

test('the answer to a question is no message; what is written while the tool it allowed still runs is', () => {
  const t = drafts('awaiting-permission');
  for (const answer of [['1'], ['\u001b[B', '\r'], ['\u001b']]) {
    t.hook('PermissionRequest');
    t.type(...answer);
    assert.equal(t.has(), false, JSON.stringify(answer));
  }
  t.type('and tell the bui');
  assert.equal(t.has(), true);
  t.hook('PermissionRequest');
  t.type('1');
  t.hook('UserPromptSubmit');
  assert.equal(t.has(), true, 'the answer sent nothing');
  const other = drafts('awaiting-permission');
  other.hook('PermissionRequest');
  other.bus.emit('event', { kind: 'audit.answer', sessionId: 'her', nodeId: 'n1', data: { choice: 1 } });
  other.type('\u001b[A');
  assert.equal(other.has(), true, 'answered from the page: this recalls a message');
  const words = drafts('awaiting-permission');
  words.hook('PermissionRequest');
  words.type('no, first');
  assert.equal(words.has(), true);
  const before = drafts('awaiting-permission');
  before.type('1');
  assert.equal(before.has(), false, 'asked before this hub took over');
  before.type('x');
  assert.equal(before.has(), true);
  const gate = drafts('gate');
  gate.type('1', '\r');
  assert.equal(gate.has(), false);
});

test('a key the computer never got sent nothing; a hub standing by leaves the file to the one with the port', () => {
  const t = drafts();
  t.type('half', '\r');
  t.d.lost('her');
  t.hook('UserPromptSubmit');
  assert.equal(t.has(), true);
  t.at.standby = true;
  t.type('\r');
  t.hook('SessionStart', { source: 'resume' });
  assert.deepEqual([...t.kept.values()].map((d) => d.sends), [0]);
  t.at.standby = false;
  t.bus.emit('session.removed', 'her');
  assert.equal(t.kept.size, 0);
  t.d.lost('her');
  assert.equal(t.has(), false, 'nothing was begun');
});

test('keys misread do not silence her for ever, and a file that cannot be written loses no key', () => {
  const t = drafts();
  t.kept.set('her', { at: Date.now() - 25 * 3600_000, sends: 0 });
  assert.equal(t.has(), false);
  t.type('a');
  assert.equal(t.has(), true, 'and the next key counts again');
  t.at.broken = true;
  assert.doesNotThrow(() => { t.type('a', '\r'); t.hook('UserPromptSubmit'); t.hook('SessionStart'); t.d.lost('other'); });
  assert.throws(() => readDraft({ at: 1 }), 'another shape reads as absent');
});
