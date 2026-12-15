import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Actor, FleetEvent, NodeInfo, SessionInfo } from '@fleet/protocol';
import { MemoryStore, search } from '@fleet/memory';
import type { Hub } from '../fleet/index.ts';
import { MemoryFeed, episodeOfEvent } from './index.ts';

const session = (over: Partial<SessionInfo> = {}) => ({ id: 's1', nodeId: 'n1', accountId: 'a1', name: 'builder', cwd: '/w/app', role: 'worker', state: 'idle', ...over }) as SessionInfo;
const node = { id: 'n1', name: 'laptop' } as NodeInfo;
const ev = (kind: string, data: Record<string, unknown>, over: Partial<FleetEvent> = {}) =>
  ({ id: 1, at: '2026-12-14T10:00:00.000Z', kind, sessionId: 's1', nodeId: 'n1', accountId: 'a1', actor: null, data, ...over }) as unknown as FleetEvent;

test('episodeOfEvent: prompts and replies of workers and the supervisor; never probes, logins or other events', () => {
  assert.deepEqual(episodeOfEvent(ev('hook.UserPromptSubmit', { prompt: 'fix the lint' }), session(), node),
    { at: '2026-12-14T10:00:00.000Z', sessionId: 's1', nodeId: 'n1', title: 'builder', where: 'laptop · /w/app', kind: 'prompt', text: 'fix the lint', integrity: 'model' });
  assert.equal(episodeOfEvent(ev('hook.UserPromptSubmit', { prompt: 'status?' }), session({ role: 'supervisor' }), node)?.integrity, 'principal', 'a prompt to Lysica is the owner\'s');
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: 'done: lint fixed' }), session(), node)?.integrity, 'untrusted', 'a reply is untrusted');
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: 'x' }), session({ role: 'probe' }), node), null);
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: 'x' }), session({ role: 'login' }), node), null);
  assert.equal(episodeOfEvent(ev('hook.PreToolUse', { tool: 'Bash' }), session(), node), null);
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: '  ' }), session(), node), null);
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: 'x' }), undefined, node), null);
});

function fakeHub() {
  const audits: Array<[Actor, string, Record<string, unknown>]> = [];
  const hub = {
    bus: new EventEmitter(),
    sessions: new Map([['s1', session()]]),
    nodes: new Map([['n1', node]]),
    humanIsActive: () => false,
    db: { setting: () => null },
    audit: (a: Actor, action: string, _r: unknown, data: Record<string, unknown> = {}) => { audits.push([a, action, data]); },
  } as unknown as Hub;
  return { hub, audits };
}

test('the feed records what the hub announces, live, and a forgotten session takes its episodes', async () => {
  const { hub } = fakeHub();
  const feed = new MemoryFeed(hub, new MemoryStore(':memory:'), null, { retentionDays: 180, tickMs: 60_000 });
  feed.start();
  hub.bus.emit('event', ev('hook.UserPromptSubmit', { prompt: 'deploy the staging cluster' }));
  hub.bus.emit('event', ev('hook.Stop', { lastMessage: 'Staging cluster deployed; smoke tests green.' }));
  assert.equal(feed.store.stats().episodes, 2);
  const found = await search(feed.store, null, 'staging cluster');
  assert.equal(found.mode, 'words');
  assert.equal(found.hits.length, 2);
  hub.bus.emit('event', ev('audit.forget', {}));
  assert.equal(feed.store.stats().episodes, 0);
  feed.stop();
  hub.bus.emit('event', ev('hook.Stop', { lastMessage: 'after stop' }));
  assert.equal(feed.store.stats().episodes, 0, 'a stopped feed records nothing');
});
