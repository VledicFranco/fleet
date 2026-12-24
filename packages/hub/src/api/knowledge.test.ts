// A-18 on a real hub and server, with two of the owner's domains in the file: whose words Lysica may quote, which domain a note
// is filed in whatever the request says, what follows a session into another, and who marks a note as true everywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MemoryStore, type Fact } from '@fleet/memory';
import { DomainsFile, type SessionInfo } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import type { DomainsConfig } from '../domains/index.ts';
import { closeAll, owner, until, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;
type Node = Awaited<ReturnType<World['node']>>;
const file = (bakery: string, band: string): DomainsConfig => ({ file: '/etc/domains.json', ...DomainsFile.parse({ domains: [
  { id: 'bakery', name: 'The bakery', folders: [{ path: bakery }] }, { id: 'band', name: 'The band', folders: [{ path: band }] },
] }) });

interface Answer { status: number; body: { error?: string; fact: Fact; facts: Fact[]; existing?: boolean; hits: Array<{ source: string; text: string }> } }
async function call(w: World, as: 'owner' | 'lysica', method: string, p: string, body?: Record<string, unknown>): Promise<Answer> {
  const { base, cookie } = await owner(w);
  const headers: Record<string, string> = as === 'owner' ? { cookie, origin: `http://${base}` } : { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` };
  const r = await fetch(`http://${base}/api/${p}`, { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json() as Answer['body'] };
}
const keep = (w: World, body: Record<string, unknown>, as: 'owner' | 'lysica' = 'lysica') => call(w, as, 'POST', 'memory/facts', { subject: 'oven', ...body });
/** How many rows a search finds, by where they are kept. */
const found = async (w: World, q: string) => (await call(w, 'lysica', 'GET', `memory/search?${q}`)).body.hits.map((h) => h.source).sort();
const session = (id: string, cwd: string): SessionInfo => ({ id, nodeId: 'n1', accountId: 'a2', name: id, cwd, role: 'worker', state: 'idle', createdAt: 't', updatedAt: 't', cols: 80, rows: 24, autoRotate: false, grant: 'observe' });
/** A computer with a worker in each domain and one in none, each of which answered once. */
async function answered(w: World, at = new Date().toISOString()): Promise<Node> {
  const n = await w.node('idle');
  for (const [id, cwd] of [['s-oven', '/srv/bakery'], ['s-song', '/srv/band'], ['s-loose', '/tmp/x']]) {
    n.send({ t: 'session', session: session(id, cwd) });
    n.send({ t: 'event', event: { at, kind: 'hook.Stop', sessionId: id, actor: null, data: { lastMessage: `The oven of ${id} is warm` } } });
  }
  await n.heard();
  return n;
}
/** A hub of its own for the test; `on` twice is a restart: the store and the hub's folder stay. */
async function fleet(run: (on: (domains?: DomainsConfig) => Promise<World>, store: MemoryStore) => Promise<void>): Promise<void> {
  const store = new MemoryStore(':memory:');
  let w: World | null = null, dir: string | undefined;
  const off = async () => { const last = w; w = null; await last?.done(true); };
  try {
    await run(async (domains = file('/srv/bakery', '/srv/band')) => { await off(); w = await world(dir, null, undefined, { domains }, { digest: store }); dir = w.dir; return w; }, store);
  } finally { await closeAll(off, () => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); }, () => store.close()); }
}

test('A-18 AC-1 and AC-5: a note is filed in the domain of the session or the task it names, whatever domain the request names', () => fleet(async (on) => {
  const w = await on();
  const n = await answered(w, '2026-12-01T10:00:00.000Z');
  const kept = await keep(w, { text: 'The oven is warm by ten', source: 'session:s-oven', quote: 'the oven of s-oven is WARM', domain: 'band' });
  assert.equal(kept.status, 200, kept.body.error);
  const { source, quote, day, domain, author, general } = kept.body.fact;
  assert.deepEqual({ source, quote, day, domain, author, general }, { source: 'session:s-oven', quote: 'the oven of s-oven is WARM', day: '2026-12-01', domain: 'bakery', author: 'lysica', general: false });
  const audit = w.db.auditEvents().find((e) => e.kind === 'audit.memory.remember')!;
  assert.deepEqual(Object.keys(audit.data).sort(), ['fact', 'integrity', 'kind', 'replaces'], 'the timeline has neither its words nor its source');

  const t = w.db.tasks.add({ key: 'k', objective: 'o', output: 'o', done: {} as never, nodeId: 'n1', cwd: '/srv/band', accountId: null, model: null, maxAttempts: 1, deadlineAt: '2027-01-01T00:00:00.000Z', createdBy: 'human' }).task;
  const domainOf = async (body: Record<string, unknown>) => { const r = await keep(w, { ...body, domain: 'bakery' }); assert.equal(r.status, 200, r.body.error); return r.body.fact.domain; };
  assert.equal(await domainOf({ text: 'From a task that never ran', source: `task:${t.id}` }), null);
  w.db.tasks.update(t.id, { attempts: 0 }, { sessionId: 's-song' });
  assert.equal(await domainOf({ text: 'From a task of the band', source: `task:${t.id}` }), 'band');
  assert.equal(await domainOf({ text: 'From a session in none', source: 'session:s-loose', quote: 'is warm' }), null);
  assert.equal((await call(w, 'owner', 'POST', 'workstreams', { objective: 'New oven', done: 'it bakes', domain: 'bakery' })).status, 200);
  assert.equal(await domainOf({ text: 'From a workstream', source: 'workstream:1' }), null, 'its domain is free words, and is not used');
  assert.equal(await domainOf({ text: 'From the web', source: 'https://example.com/ovens' }), null);
  assert.equal(await domainOf({ text: 'Her own' }), null);

  n.send({ t: 'session.removed', sessionId: 's-oven' });
  await until('the session to be gone', () => !w.hub.sessions.has('s-oven'));
  assert.equal(await domainOf({ text: 'After it was gone', source: 'session:s-oven', quote: 'is warm' }), 'bakery', 'a session gone from the list left its domain on what it said');
  for (const [src, says] of [['session:s-never', /no such session/], [`task:${t.id + 1}`, /no such task/], ['workstream:2', /no workstream 2/]] as const) {
    const r = await keep(w, { text: `From ${src}`, source: src, quote: 'x' });
    assert.deepEqual([r.status, says.test(r.body.error!)], [404, true], `${src}: ${r.body.error}`);
  }
  assert.equal((await keep(w, { text: 'From somebody', source: 'a friend' })).status, 400);
}));

test('A-18 AC-4: a search in a domain of the file finds what is kept from it alone; any other name is refused', () => fleet(async (on) => {
  const w = await on();
  await answered(w);
  await keep(w, { text: 'The oven is warm by ten', source: 'session:s-oven', quote: 'is warm' });
  assert.deepEqual(await found(w, 'q=oven&domain=bakery'), ['episode', 'fact']);
  assert.deepEqual(await found(w, 'q=oven&domain=band'), ['episode']);
  assert.deepEqual(await found(w, 'domain=band'), ['episode'], 'the newest too');
  assert.equal((await found(w, 'q=oven')).length, 4, 'without one, everything');
  for (const no of ['shop', 'default', '', 'The%20bakery']) {
    const r = await call(w, 'lysica', 'GET', `memory/search?q=oven&domain=${no}`);
    assert.deepEqual([r.status, r.body.error], [400, 'there is no such domain in the domains file: it has bakery, band'], `«${no}»`);
  }
}));

test('A-18 AC-6: what is kept from a session goes where it goes: as it joins a domain, and as the owner corrects it', () => fleet(async (on) => {
  /** The stand-in computer's own session, in /w, is in its inventory each time. */
  const running = async (domains: DomainsConfig) => { const w = await on(domains); return { w, n: await w.node('idle') }; };
  const at = new Date().toISOString();
  const first = await running({ file: null, domains: [] });
  first.n.send({ t: 'event', event: { at, kind: 'hook.Stop', sessionId: 's-n1', actor: null, data: { lastMessage: 'The oven is warm' } } });
  await first.n.heard();
  assert.equal((await keep(first.w, { text: 'The oven is warm by ten', source: 'session:s-n1', quote: 'is warm' })).body.fact.domain, null);
  const both = ['episode', 'fact'];
  const mistaken = await running(file('/srv/bakery', '/w'));
  assert.deepEqual([await found(mistaken.w, 'q=oven&domain=band'), await found(mistaken.w, 'q=oven&domain=bakery')], [both, []], 'recorded: in the domain the file gave it');
  const right = await running(file('/w', '/srv/band'));
  assert.deepEqual([await found(right.w, 'q=oven&domain=band'), await found(right.w, 'q=oven&domain=bakery')], [both, []], 'the file alone moves nothing: the session stays');
  assert.equal((await call(right.w, 'owner', 'DELETE', 'sessions/s-n1/domain')).status, 200);
  assert.deepEqual([await found(right.w, 'q=oven&domain=band'), await found(right.w, 'q=oven&domain=bakery')], [[], both], 'corrected by the owner');
}));

test('A-18 AC-7: Lysica\'s note from a session quotes what it said, or is refused with the reason; the owner\'s own is not asked', () => fleet(async (on, store) => {
  const w = await on();
  await answered(w);
  for (const [src, quote] of [['session:s-oven', 'the oven is cold'], ['session:s-song', 'The oven of s-oven'], ['session:s-oven', undefined], ['owner', 'The oven of s-oven is warm']]) {
    const r = await keep(w, { text: 'The oven is cold', source: src, quote });
    assert.deepEqual([r.status, /^not_recorded: Fleet recorded no such words from/.test(r.body.error!)], [400, true], `${src} «${quote}»: ${r.body.error}`);
  }
  assert.equal(store.facts().length, 0, 'nothing was kept');
  assert.equal(w.db.auditEvents().filter((e) => e.kind.startsWith('audit.memory.')).length, 0);
  assert.equal((await keep(w, { text: 'The oven is cold', source: 'owner', quote: 'It is cold' }, 'owner')).status, 200);
}));

test('A-18 AC-8: only the owner marks a note as general, and every domain finds it then', () => fleet(async (on) => {
  const w = await on();
  const { id } = (await keep(w, { text: 'Nobody works on Sundays' })).body.fact;
  const mark = (as: 'owner' | 'lysica', general: unknown, of = id) => call(w, as, 'PUT', `memory/facts/${of}/general`, { general });
  assert.equal((await mark('lysica', true)).status, 403);
  assert.deepEqual(await found(w, 'q=Sundays&domain=band'), [], 'her mark did nothing');
  for (const [as, status] of [['lysica', 403], ['owner', 400]] as const) assert.equal((await keep(w, { text: 'Kept as general', general: true }, as)).status, status, `${as}, as it is kept`);
  const marked = await mark('owner', true);
  assert.deepEqual([marked.status, marked.body.fact.general, marked.body.fact.domain], [200, true, null]);
  assert.deepEqual(await found(w, 'q=Sundays&domain=band'), ['fact']);
  assert.equal((await mark('owner', false)).body.fact.general, false);
  assert.deepEqual(await found(w, 'q=Sundays&domain=band'), []);
  assert.deepEqual([(await mark('owner', 'yes')).status, (await mark('owner', true, 99)).status], [400, 404]);
  assert.deepEqual(w.db.auditEvents().filter((e) => e.kind === 'audit.memory.general').map((e) => [e.actor, e.data]).reverse(), [['human', { fact: id, general: true }], ['human', { fact: id, general: false }]]);
  assert.equal((await call(w, 'owner', 'POST', `memory/facts/${id}/forget`, {})).status, 200);
  assert.equal((await mark('owner', true)).status, 409, 'a forgotten one has nothing left to mark');
}));
