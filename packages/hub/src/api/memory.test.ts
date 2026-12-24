import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Actor, FleetEvent, NodeInfo, SessionInfo } from '@fleet/protocol';
import { MemoryStore, search } from '@fleet/memory';
import type { Hub } from '../fleet/index.ts';
import { HttpError } from '../errors.ts';
import { MemoryFeed } from '../memory/index.ts';
import { Features } from './feature.ts';
import { apiRouter, hubFeatures } from './features.ts';
import type { Ctx } from './router.ts';

const session = (over: Partial<SessionInfo> = {}) => ({ id: 's1', nodeId: 'n1', accountId: 'a1', name: 'builder', cwd: '/w/app', role: 'worker', state: 'idle', ...over }) as SessionInfo;
const node = { id: 'n1', name: 'laptop' } as NodeInfo;
const ev = (kind: string, data: Record<string, unknown>, over: Partial<FleetEvent> = {}) =>
  ({ id: 1, at: '2026-12-14T10:00:00.000Z', kind, sessionId: 's1', nodeId: 'n1', accountId: 'a1', actor: null, data, ...over }) as unknown as FleetEvent;

function fakeHub() {
  const audits: Array<[Actor, string, Record<string, unknown>]> = [];
  const hub = {
    bus: new EventEmitter(),
    sessions: new Map([['s1', session()], ['l1', session({ id: 'l1', role: 'supervisor' })]]),
    nodes: new Map([['n1', { ...node, online: true }]]),
    reported: new Set(['n1']),
    humanIsActive: () => false,
    cfg: { supervisorGate: 'shadow', rotateResumePrompt: 'continue' },
    event: () => undefined,
    db: { setting: () => null, sessionEvents: () => [] },
    audit: (a: Actor, action: string, _r: unknown, data: Record<string, unknown> = {}) => { audits.push([a, action, data]); },
  } as unknown as Hub;
  return { hub, audits };
}

const ctx = (actor: Actor, o: { params?: string[]; body?: Record<string, unknown>; query?: string } = {}) =>
  ({ actor, params: o.params ?? [], body: o.body ?? {}, url: new URL(`http://x/${o.query ?? ''}`), res: { on() {} } }) as unknown as Ctx;


test('memory routes: the credential decides the author, Lysica cannot overwrite or forget the owner, writes are audited', async () => {
  const { hub, audits } = fakeHub();
  const feed = new MemoryFeed(hub, new MemoryStore(':memory:'), null, { retentionDays: 180, tickMs: 60_000 });
  const router = apiRouter(hub, { memory: { feed } });
  const remember = router.match('POST', '/api/memory/facts')!.route;
  const owner = await remember.h(ctx('human', { body: { subject: 'owner', text: 'Prefers short answers', kind: 'preference', author: 'lysica' } })) as { fact: { id: number; author: string } };
  assert.equal(owner.fact.author, 'owner', 'the body cannot claim an author');
  await assert.rejects(async () => remember.h(ctx('supervisor', { body: { subject: 'owner', text: 'Prefers long answers', replaces: owner.fact.id } })),
    (e: unknown) => e instanceof HttpError && e.status === 409);
  const forget = router.match('POST', '/api/memory/facts/1/forget')!.route;
  await assert.rejects(async () => forget.h(ctx('supervisor', { params: [String(owner.fact.id)] })), (e: unknown) => e instanceof HttpError && e.status === 409);
  const mine = await remember.h(ctx('supervisor', { body: { subject: 'fleet', text: 'The e2e suite takes three minutes' } })) as { fact: { id: number; author: string } };
  assert.equal(mine.fact.author, 'lysica');
  await forget.h(ctx('supervisor', { params: [String(mine.fact.id)] }));
  await assert.rejects(async () => remember.h(ctx('human', { body: { subject: 'x', text: 'token=abcdefghijkl' } })), (e: unknown) => e instanceof HttpError && e.status === 400);
  await assert.rejects(async () => remember.h(ctx('human', { body: { subject: 'x', text: 'hello there', kind: 'gossip' } })), (e: unknown) => e instanceof HttpError && e.status === 400);
  assert.deepEqual(audits.filter(([, action]) => action.startsWith('memory.')).map(([a, action]) => `${a} ${action}`), ['human memory.remember', 'supervisor memory.remember', 'supervisor memory.forget']);
  const facts = await router.match('GET', '/api/memory/facts')!.route.h(ctx('supervisor')) as { facts: Array<{ id: number }> };
  assert.deepEqual(facts.facts.map((f) => f.id), [owner.fact.id]);
});

test('A-17 AC-2: without words to look for, a search answers the newest, and the owner\'s own alone when asked', async () => {
  const { hub } = fakeHub();
  const feed = new MemoryFeed(hub, new MemoryStore(':memory:'), null, { retentionDays: 180, tickMs: 60_000 });
  const at = (minute: number) => ({ at: `2026-12-14T10:0${minute}:00.000Z` });
  feed.take(ev('hook.UserPromptSubmit', { prompt: 'Book the window seats', sentBy: 'human' }, { sessionId: 'l1', ...at(1) }));
  feed.take(ev('hook.UserPromptSubmit', { prompt: 'continue', sentBy: 'system' }, { sessionId: 'l1', ...at(2) }));
  feed.take(ev('hook.Stop', { lastMessage: 'the worker says hello' }, at(3)));
  const search = async (query: string) => (await apiRouter(hub, { memory: { feed } }).match('GET', '/api/memory/search')!.route.h(ctx('supervisor', { query }))) as { mode: string; hits: Array<{ text: string }> };
  assert.deepEqual((await search('')).hits.map((h) => h.text), ['the worker says hello', 'continue', 'Book the window seats']);
  const owner = await search('?only=owner');
  assert.deepEqual([owner.mode, owner.hits.map((h) => h.text)], ['newest', ['Book the window seats']]);
  assert.deepEqual((await search('?only=owner&q=hello')).hits, [], 'a worker\'s words are never the owner\'s');
  await assert.rejects(() => search('?only=gossip'), (e: unknown) => e instanceof HttpError && e.status === 400 && /facts, episodes, owner/.test(e.message));
});

test('A-18 AC-6: what is kept from a session follows it into the domain the hub has it in, never one an event names; what no event moved is filed when this hub serves, and once a day', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { hub } = fakeHub();
  const store = new MemoryStore(':memory:');
  const feed = new MemoryFeed(hub, store, null, { retentionDays: 180, tickMs: 60_000 });
  const memory = new Features(hubFeatures(hub, { memory: { feed } }).filter((f) => f.name === 'memory'));
  const kept = async () => (await search(store, null, 'oven')).hits.map((h) => (h.source === 'fact' ? store.fact(h.id)!.domain : store.sessionDomain(h.sessionId!)));
  const goes = (domain: string | undefined) => { hub.sessions.get('s1')!.domain = domain; };
  goes('default');
  memory.start();
  hub.bus.emit('event', ev('hook.Stop', { lastMessage: 'The oven is warm' }, { at: new Date().toISOString() })); // an older one goes at the day's end
  store.remember({ kind: 'note', subject: 'oven', text: 'The oven is warm by ten', author: 'lysica', source: { kind: 'session', id: 's1' }, quote: 'oven is warm', session: { id: 's1', domain: null } });
  assert.deepEqual(await kept(), [null, null]);
  goes('bakery');
  hub.bus.emit('event', ev('session.domain', { domain: 'band' }));
  assert.deepEqual(await kept(), ['bakery', 'bakery'], 'a computer may write the event: the registry is asked');
  goes('default');
  hub.bus.emit('event', ev('audit.domain', { from: 'bakery', to: 'band' }));
  assert.deepEqual(await kept(), [null, null], 'corrected into none');
  goes('band');
  assert.deepEqual(await kept(), [null, null], 'as an older release leaves it: it moves nothing');
  memory.serve();
  assert.deepEqual(await kept(), ['band', 'band']);
  goes('bakery');
  t.mock.timers.tick(86_400_000);
  assert.deepEqual(await kept(), ['bakery', 'bakery'], 'a day later');
  (hub as unknown as { handingOver: boolean }).handingOver = true;
  goes('band');
  t.mock.timers.tick(86_400_000);
  assert.deepEqual(await kept(), ['bakery', 'bakery'], 'a hub that hands over leaves it to the one that serves');
  memory.stop();
});

test('memory routes: off answers 503 except stats', async () => {
  const { hub } = fakeHub();
  const off = apiRouter(hub);
  await assert.rejects(async () => off.match('GET', '/api/memory/search')!.route.h(ctx('human', { query: '?q=x' })), (e: unknown) => e instanceof HttpError && e.status === 503);
  assert.deepEqual(await off.match('GET', '/api/memory/stats')!.route.h(ctx('human')), { enabled: false });
});

test('memory routes: a ?limit= that is not a positive whole number falls back to the default instead of failing or reading everything', async () => {
  const { hub } = fakeHub();
  const store = new MemoryStore(':memory:');
  // One fact a day: the store takes at most 60 new facts a day from one author.
  for (let i = 0; i < 120; i++) store.remember({ kind: 'project', subject: `deploy ${i}`, text: `Deploy step ${i} runs the gates first`, author: 'owner' }, new Date(Date.UTC(2026, 0, 1 + i)).toISOString());
  const router = apiRouter(hub, { memory: { feed: new MemoryFeed(hub, store, null, { retentionDays: 180, tickMs: 60_000 }) } });
  const count = async (route: string, query: string) => {
    const out = await router.match('GET', route)!.route.h(ctx('human', { query })) as { facts?: unknown[]; hits?: unknown[] };
    return (out.facts ?? out.hits)!.length;
  };
  for (const limit of ['abc', '2.5x', '-1', '0', '']) {
    assert.equal(await count('/api/memory/facts', `?limit=${limit}`), 100, `facts, limit=${limit}`);
    assert.equal(await count('/api/memory/search', `?q=deploy&limit=${limit}`), 8, `search, limit=${limit}`);
  }
  assert.equal(await count('/api/memory/facts', '?limit=2.5'), 2, 'a fraction is rounded down, not a 500');
  assert.equal(await count('/api/memory/search', '?q=deploy&limit=2.5'), 2);
  assert.equal(await count('/api/memory/facts', '?limit=7'), 7);
  assert.equal(await count('/api/memory/facts', '?limit=1e20'), 120, 'a number past what SQLite takes reads every fact (up to the cap of 500), not a 500');
  assert.equal(await count('/api/memory/search', '?q=deploy&limit=1e20'), 25, 'search caps at 25');
});
