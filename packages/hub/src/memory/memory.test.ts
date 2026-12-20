import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Actor, FleetEvent, NodeInfo, SessionInfo } from '@fleet/protocol';
import { MemoryStore, search } from '@fleet/memory';
import type { Hub } from '../fleet/index.ts';
import { releaseNews } from '../lysica/index.ts';
import { MemoryFeed, episodeOfEvent } from './index.ts';

const session = (over: Partial<SessionInfo> = {}) => ({ id: 's1', nodeId: 'n1', accountId: 'a1', name: 'builder', cwd: '/w/app', role: 'worker', state: 'idle', ...over }) as SessionInfo;
const node = { id: 'n1', name: 'laptop' } as NodeInfo;
const ev = (kind: string, data: Record<string, unknown>, over: Partial<FleetEvent> = {}) =>
  ({ id: 1, at: '2026-12-14T10:00:00.000Z', kind, sessionId: 's1', nodeId: 'n1', accountId: 'a1', actor: null, data, ...over }) as unknown as FleetEvent;

test('episodeOfEvent: prompts and replies of workers and the supervisor; never probes, logins or other events', () => {
  assert.deepEqual(episodeOfEvent(ev('hook.UserPromptSubmit', { prompt: 'fix the lint' }), session(), node),
    { at: '2026-12-14T10:00:00.000Z', sessionId: 's1', nodeId: 'n1', title: 'builder', where: 'laptop · /w/app', kind: 'prompt', text: 'fix the lint', integrity: 'model' });
  assert.equal(episodeOfEvent(ev('hook.UserPromptSubmit', { prompt: 'status?' }), session({ role: 'supervisor' }), node)?.integrity, 'principal', 'a prompt to Lysica is the owner\'s');
  assert.equal(episodeOfEvent(ev('hook.UserPromptSubmit', { prompt: releaseNews([{ kind: 'back', release: null, to: null, reason: 'x' }]) }), session({ role: 'supervisor' }), node)?.integrity, 'untrusted', 'Fleet\'s note quotes commits and build output: never the owner\'s words');
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: 'done: lint fixed' }), session(), node)?.integrity, 'untrusted', 'a reply is untrusted');
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: 'x' }), session({ role: 'probe' }), node), null);
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: 'x' }), session({ role: 'login' }), node), null);
  assert.equal(episodeOfEvent(ev('hook.PreToolUse', { tool: 'Bash' }), session(), node), null);
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: '  ' }), session(), node), null);
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: 'x' }), undefined, node), null);
});

test('A-17 AC-2: only what the owner typed to Lysica is the owner\'s word: not the hub\'s own prompt after a rotation, nor one she may have typed', () => {
  const said = (prompt: string, over: Partial<SessionInfo> = {}) => episodeOfEvent(ev('hook.UserPromptSubmit', { prompt }), session({ role: 'supervisor', grant: 'observe', ...over }), node, 'continue')?.integrity;
  assert.equal(said('Window seats, please'), 'principal');
  assert.equal(said('continue'), 'model', 'the hub types it when an account ran out');
  assert.equal(said('continue with the flights'), 'principal');
  assert.equal(said('Window seats, please', { grant: 'drive' }), 'model', 'a session she may drive herself: the hook does not say who typed');
  assert.equal(episodeOfEvent(ev('hook.UserPromptSubmit', { prompt: 'x' }), session({ role: 'supervisor' }), node, '')?.integrity, 'principal', 'a hub that types nothing after a rotation');
});

function fakeHub() {
  const audits: Array<[Actor, string, Record<string, unknown>]> = [];
  const hub = {
    bus: new EventEmitter(),
    sessions: new Map([['s1', session()]]),
    nodes: new Map([['n1', node]]),
    humanIsActive: () => false,
    cfg: { rotateResumePrompt: 'continue' },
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

test('a hub handing over to a newer release (ADR-006) leaves indexing to the hub with the port', async () => {
  const { hub } = fakeHub();
  let embedded = 0;
  const embedder = { model: 'test', dims: 2, embed: async (texts: string[]) => { embedded += texts.length; return texts.map(() => new Float32Array([1, 0])); } };
  const feed = new MemoryFeed(hub, new MemoryStore(':memory:'), embedder, { retentionDays: 180, tickMs: 15 });
  const h = hub as unknown as { handingOver: boolean };
  h.handingOver = true;
  feed.start();
  try {
    // Written by the other hub (one memory.db): only the timer could index it here.
    feed.store.addEpisode({ at: '2026-12-14T10:00:00.000Z', sessionId: 's1', nodeId: 'n1', title: 'builder', where: 'laptop', kind: 'prompt', text: 'ship the release notes', integrity: 'model' });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(embedded, 0, 'no indexing on standby');
    h.handingOver = false;
    for (let i = 0; i < 50 && embedded === 0; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(embedded, 1, 'indexed once this hub serves again');
  } finally { feed.stop(); }
});
