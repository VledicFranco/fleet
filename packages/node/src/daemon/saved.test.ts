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

test('that a session asks about another folder than its own is not written down: what resumes asks anew, and a release from before this would keep it for every question after it', () => {
  const asks = info('w', { state: 'gate', gate: 'trust', otherFolder: true });
  assert.deepEqual(savedSessions([s(asks)], new Map(), new Map()).map((x) => ['otherFolder' in x.info, x.info.state, x.info.gate]), [[false, 'gate', 'trust']]);
  assert.equal(asks.otherFolder, true, 'the live one keeps it');
  // Nor what its browser shows (ADR-040): a node of a release before that field, started from this state after a rollback, would say it for ever.
  assert.deepEqual(savedSessions([s(info('w', { browsing: { site: 'bank.example.com', held: true, touched: true } }))], new Map(), new Map()).map((x) => 'browsing' in x.info), [false]);
});

test('the limits a session went on after are saved with it, or not named at all: also of one that died on trial, those it knew as it died, since its conversation shows them', () => {
  const past = ['You\'ve hit your session limit · resets 3am (UTC)'], died = info('b', { state: 'exited', exitCode: 137 }), before: PersistedSession = { info: info('b', { state: 'busy' }) };
  const out = savedSessions([{ ...s(info('a')), pastLimits: past }, { ...s(died), pastLimits: past }, { ...s(info('c')), pastLimits: [] }], new Map([['b', before]]), new Map());
  assert.deepEqual(out, [{ info: info('a'), extras: undefined, pastLimits: past }, { ...before, pastLimits: past }, { info: info('c'), extras: undefined }]);
  assert.equal(before.pastLimits, undefined, 'what the trial found is left as it was');
});

test('whom a session\'s claude was last started as is saved with it, or not named at all; of one that died on trial the last one, so that the rollback does not say the same move again', () => {
  const died = info('b', { state: 'exited', exitCode: 137 }), before: PersistedSession = { info: info('b', { state: 'busy' }), login: 'first@example.com' };
  const out = savedSessions([{ ...s(info('a')), login: null }, { ...s(died), login: 'second@example.com' }], new Map([['b', before]]), new Map());
  assert.deepEqual(out, [{ info: info('a'), extras: undefined }, { ...before, login: 'second@example.com' }]);
});

test('a first prompt that a session took on trial, or that was told as not typed, stays so once it died: the rollback tells nobody again that it is still to go in', () => {
  const first = (why: string | null) => ({ text: 'Build it', why }), held = new Map<string, PersistedSession>([['w', { info: info('w', { firstPrompt: first(null) }) }]]);
  const after = (now: SessionInfo['firstPrompt']) => savedSessions([s(info('w', { state: 'exited', exitCode: 1, firstPrompt: now }))], held, new Map())[0].info;
  assert.deepEqual([after(null), after(first('Fleet was started again'))].map((i) => [i.state, i.firstPrompt]), [['idle', null], ['idle', first('Fleet was started again')]]);
  assert.deepEqual(held.get('w')!.info.firstPrompt, first(null), 'what the trial found is left as it was');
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
