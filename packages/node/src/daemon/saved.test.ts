// What state.json keeps: resumable roles only, and a session that died on a release's trial as the trial found it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import type { PersistedSession } from '../store/index.ts';
import { savedSessions } from './saved.ts';

const info = (id: string, over: Partial<SessionInfo> = {}) => ({ id, role: 'worker', state: 'idle', exitCode: null, ...over }) as SessionInfo;
const s = (i: SessionInfo, killRequested = false) => ({ id: i.id, info: i, killRequested });

test('only workers and supervisors are saved, each with its launch extras', () => {
  const out = savedSessions([s(info('w')), s(info('l', { role: 'login' })), s(info('p', { role: 'probe' })), s(info('sup', { role: 'supervisor' }))],
    new Map(), new Map([['sup', { appendSystemPrompt: 'charter' }]]));
  assert.deepEqual(out.map((x) => x.info.id), ['w', 'sup']);
  assert.deepEqual(out[1].extras, { appendSystemPrompt: 'charter' });
});

test('the question a session waits with is not written down, nor its screen at any time: a tool can be given a password to type into a page', () => {
  const asks = info('w', { state: 'awaiting-permission', preview: 'browser_type(text: "hunter2")', pendingPermission: { tool: 'mcp__browser__type', summary: '{"text":"hunter2"}', brief: '{text}' } });
  const works = { ...asks, state: 'busy' as const, pendingPermission: null };
  const out = [...savedSessions([s(asks), s(works)], new Map(), new Map()), ...savedSessions([s({ ...asks, state: 'exited', exitCode: 137 })], new Map([['w', { info: asks }]]), new Map())];
  assert.ok(!JSON.stringify(out).includes('hunter2'));
  assert.deepEqual(out.map((x) => x.info.state), ['awaiting-permission', 'busy', 'awaiting-permission'], 'a resume still knows that it ran');
  assert.equal(asks.pendingPermission?.summary, '{"text":"hunter2"}', 'the live one keeps it');
});

test('on trial, a session whose own process died is saved as held; one killed or exited cleanly is saved as it is', () => {
  const before: PersistedSession = { info: info('a', { state: 'busy' }) };
  const held = new Map([['a', before], ['b', { info: info('b', { state: 'busy' }) }], ['c', { info: info('c', { state: 'busy' }) }]]);
  const out = savedSessions([
    s(info('a', { state: 'exited', exitCode: 137 })), // crashed on trial: the rollback resumes it
    s(info('b', { state: 'exited', exitCode: 137 }), true), // killed on purpose
    s(info('c', { state: 'exited', exitCode: 0 })), // exited cleanly by itself
  ], held, new Map());
  assert.equal(out[0], before);
  assert.deepEqual(out.slice(1).map((x) => [x.info.id, x.info.state]), [['b', 'exited'], ['c', 'exited']]);
});
