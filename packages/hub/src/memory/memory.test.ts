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
  assert.equal(episodeOfEvent(ev('hook.UserPromptSubmit', { prompt: 'status?', sentBy: 'human' }), session({ role: 'supervisor' }), node)?.integrity, 'principal', 'a prompt the owner sent Lysica is the owner\'s');
  assert.equal(episodeOfEvent(ev('hook.UserPromptSubmit', { prompt: releaseNews([{ kind: 'back', release: null, to: null, reason: 'x' }]) }), session({ role: 'supervisor' }), node)?.integrity, 'untrusted', 'Fleet\'s note quotes commits and build output: never the owner\'s words');
  assert.equal(episodeOfEvent(ev('hook.UserPromptSubmit', { prompt: `x${releaseNews([{ kind: 'back', release: null, to: null, reason: 'x' }])}` }), session({ role: 'supervisor' }), node)?.integrity, 'untrusted', 'keys typed in front of the note as it went in (Home, then «x»): still Fleet\'s');
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: 'done: lint fixed' }), session(), node)?.integrity, 'untrusted', 'a reply is untrusted');
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: 'x' }), session({ role: 'probe' }), node), null);
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: 'x' }), session({ role: 'login' }), node), null);
  assert.equal(episodeOfEvent(ev('hook.PreToolUse', { tool: 'Bash' }), session(), node), null);
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: '  ' }), session(), node), null);
  assert.equal(episodeOfEvent(ev('hook.Stop', { lastMessage: 'x' }), undefined, node), null);
});

test('A-17 AC-2: only what the owner sent Lysica is the owner\'s word: not the hub\'s own prompt, one of hers, nor one nobody sent through Fleet', () => {
  const said = (sentBy: unknown, over: Partial<SessionInfo> = {}) => episodeOfEvent(ev('hook.UserPromptSubmit', { prompt: 'Window seats, please', sentBy }), session({ role: 'supervisor', ...over }), node)?.integrity;
  assert.equal(said('human'), 'principal');
  assert.equal(said('system'), 'model', 'the hub types one when an account ran out');
  assert.equal(said('supervisor', { grant: 'drive' }), 'untrusted', 'her own, to a session she may drive: she may have read a worker before');
  for (const nobody of [null, undefined]) assert.equal(said(nobody), 'untrusted', 'a background agent\'s report comes as a prompt too');
  assert.equal(said(null, { role: 'worker' }), 'model', 'a worker\'s prompts are not told apart');
});

test('A-17 AC-2 with Fleet\'s notes: the hub sends a note as its own (system), yet a prompt that holds [Fleet] is never above untrusted, whoever the hub says sent it', () => {
  const note = releaseNews([{ kind: 'back', release: null, to: null, reason: 'x' }]);
  for (const sentBy of ['system', 'human', 'supervisor', null]) {
    for (const prompt of [note, `x${note}`, `Book the window seats\n${note}`]) {
      assert.equal(episodeOfEvent(ev('hook.UserPromptSubmit', { prompt, sentBy }), session({ role: 'supervisor' }), node)?.integrity, 'untrusted', `${String(sentBy)}: ${prompt.slice(0, 30)}`);
    }
  }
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
  hub.bus.emit('event', ev('audit.forget', { failed: 'node is offline', worktree: '/w/.claude/worktrees/x-1', branch: 'fleet/x-1' }));
  assert.equal(feed.store.stats().episodes, 2, 'a forget that failed (N-7: audited as a kill is) leaves the session, and its episodes');
  hub.bus.emit('event', ev('audit.forget', {}));
  assert.equal(feed.store.stats().episodes, 0);
  feed.stop();
  hub.bus.emit('event', ev('hook.Stop', { lastMessage: 'after stop' }));
  assert.equal(feed.store.stats().episodes, 0, 'a stopped feed records nothing');
});

test('A-18 AC-4: an episode is kept in the domain the hub has its session in; Lysica\'s and one in no domain in none', () => {
  const domain = (over: Partial<SessionInfo>) => episodeOfEvent(ev('hook.Stop', { lastMessage: 'x', domain: 'forged' }), session(over), node)?.domain;
  assert.deepEqual([domain({ domain: 'bakery' }), domain({ domain: 'default' }), domain({}), domain({ role: 'supervisor' })], ['bakery', undefined, undefined, undefined]);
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
