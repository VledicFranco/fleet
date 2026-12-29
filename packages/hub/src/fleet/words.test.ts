// What Claude writes in running turns, in the hub: in memory until it is filed or its turn ends, whole for a page that connects, and never for the supervisor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { FleetEvent, HubToBrowser, SessionInfo } from '@fleet/protocol';
import { LiveWords } from './words.ts';

const ENDS = ['hook.Stop', 'hook.StopFailure', 'hook.UserPromptSubmit', 'session.started', 'session.exited', 'session.start.failed'];

function bench() {
  const bus = new EventEmitter(), sent: HubToBrowser[] = [];
  let greet = (): HubToBrowser => { throw new Error('no greeting'); };
  const s = (id: string, role = 'worker') => [id, { id, nodeId: 'n', role } as unknown as SessionInfo] as const;
  const live = new LiveWords({ bus, sessions: new Map([s('a'), s('b'), s('her', 'supervisor')]), browserChannel: (g) => { greet = g; return (m) => { sent.push(m); }; } });
  const says = (sessionId: string, id: string, from: number, text: string, node = 'n') => live.fromNode(node, { t: 'words', sessionId, said: [{ id, at: '2026-01-01T00:00:00.000Z', from, text }] });
  /** What a page that connects now is told: session, message, text. */
  const now = () => { const m = greet(); return m.t === 'words' ? m.said.flatMap((x) => x.said.map((w) => [x.sessionId, w.id, w.from, w.text])) : m; };
  return { bus, sent, says, now, live, event: (kind: string, sessionId = 'a', data: object = {}, nodeId = 'n') => bus.emit('event', { id: 1, at: '', kind, sessionId, nodeId, data } as unknown as FleetEvent) };
}

test('the pages hear each part as it comes, and one that connects in the middle of a turn all of it at once', () => {
  const b = bench();
  b.says('a', 'm', 0, 'One.');
  b.says('a', 'm', 4, ' Two.');
  b.says('b', 'x', 0, 'Else.');
  assert.deepEqual(b.sent.map((m) => (m.t === 'words' ? m.said[0].said[0].text : m.t)), ['One.', ' Two.', 'Else.']);
  assert.deepEqual(b.now(), [['a', 'm', 0, 'One. Two.'], ['b', 'x', 0, 'Else.']]);
  b.says('a', 'm', 0, 'One. Two.'); // the node is back, and says it whole
  assert.deepEqual(b.now(), [['a', 'm', 0, 'One. Two.'], ['b', 'x', 0, 'Else.']]);
});

test('a message goes as it is filed, all of a session\'s as its turn ends or it is removed, and none of another\'s', () => {
  const b = bench();
  const fill = () => { b.says('a', 'm', 0, 'One.'); b.says('a', 'k', 0, 'Two.'); b.says('b', 'x', 0, 'Else.'); };
  fill();
  b.event('hook.MessageDisplay', 'a', { id: 'm', text: 'One.' });
  assert.deepEqual(b.now(), [['a', 'k', 0, 'Two.'], ['b', 'x', 0, 'Else.']]);
  for (const kind of ['hook.PreToolUse', 'session.state']) { fill(); b.event(kind); assert.equal((b.now() as unknown[]).length, 3, kind); }
  for (const kind of ENDS) { fill(); b.event(kind); assert.deepEqual(b.now(), [['b', 'x', 0, 'Else.']], kind); }
  fill();
  for (const kind of ['hook.Stop', 'hook.StopFailure', 'hook.UserPromptSubmit']) { b.event(kind, 'a', { aside: true }); assert.equal((b.now() as unknown[]).length, 3, `${kind} of another conversation`); }
  for (const id of ['m', 'k']) b.says('a', id, 0, '');
  assert.deepEqual([b.now(), b.sent.length > 0], [[['b', 'x', 0, 'Else.']], true], 'its computer keeps it no more');
  b.bus.emit('session.removed', 'b');
  assert.deepEqual(b.now(), []);
});

test('a computer tells of its own workers alone, and ends the words of no other; what has a hole before it is told to nobody', () => {
  const b = bench();
  b.says('a', 'm', 0, 'x', 'another');
  b.says('her', 'm', 0, 'x');
  b.says('gone', 'm', 0, 'x');
  b.says('a', 'm', 9, 'x');
  assert.deepEqual([b.sent, b.now()], [[], []]);
  b.says('a', 'm', 0, 'One.');
  assert.deepEqual(b.now(), [['a', 'm', 0, 'One.']]);
  const takes = (node: string, kind: string, sessionId: string | null = 'a', data = {}) => b.live.takes(node, { kind, sessionId, data } as unknown as FleetEvent);
  for (const kind of ENDS) assert.deepEqual([takes('n', kind), takes('another', kind), takes('another', kind, 'a', { aside: true }), takes('another', kind, 'her'), takes('another', kind, 'new'), takes('another', kind, null)], [true, false, false, false, true, true], kind);
  assert.deepEqual([takes('n', 'hook.MessageDisplay'), takes('another', 'hook.MessageDisplay'), takes('n', 'hook.MessageDisplay', 'her'), takes('n', 'hook.MessageDisplay', 'new'), takes('another', 'hook.PreToolUse')], [true, false, false, false, true]);
});
