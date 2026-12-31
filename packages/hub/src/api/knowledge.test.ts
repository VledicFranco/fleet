// A-18 on a real hub and server, with two of the owner's domains in the file: whose words Lysica may quote, which domain a note
// is filed in whatever the request says, what follows a session into another, and who marks a note as true everywhere. What she
// is answered when she keeps one is tried on a hub whose conversation of hers the test writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MemoryStore, type Fact } from '@fleet/memory';
import { DomainsFile, type SessionInfo } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import type { DomainsConfig } from '../domains/index.ts';
import { MemoryFeed } from '../memory/index.ts';
import { Workstreams } from '../workstreams/index.ts';
import { apiRouter } from './features.ts';
import { called, ctx, ev, gateHub } from './gate.testkit.ts';
import { closeAll, owner, until, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;
type Node = Awaited<ReturnType<World['node']>>;
const file = (bakery: string, band: string): DomainsConfig => ({ file: '/etc/domains.json', ...DomainsFile.parse({ domains: [
  { id: 'bakery', name: 'The bakery', folders: [{ path: bakery }] }, { id: 'band', name: 'The band', folders: [{ path: band }] },
] }) });

interface Answer { status: number; body: { error?: string; fact: Fact; also?: number[]; stillKept?: unknown[]; facts: Fact[]; existing?: boolean; hits: Array<{ source: string; text: string }> } }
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
/** A computer where Lysica runs, whose conversation holds nothing from outside yet. */
async function awake(w: World): Promise<void> {
  const n = await w.node('idle');
  n.send({ t: 'session', session: { ...session('s-lysica', '/srv/lysica'), role: 'supervisor' } });
  n.send({ t: 'event', event: { at: '2026-12-01T09:00:00.000Z', kind: 'hook.SessionStart', sessionId: 's-lysica', actor: null, data: { source: 'startup' } } });
  await n.heard();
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
  assert.equal(await domainOf({ text: 'From a workstream', source: 'workstream:1' }), null, 'Lysica may change its domain, so nothing is filed by it');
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

test('A-18 AC-9: a forget answers which older versions went with the note, and names by id alone what is still kept of it; each act is on the timeline, and one named so can be read by its id', () => fleet(async (on, store) => {
  const w = await on();
  await awake(w);
  store.addEpisode({ at: '2026-12-01T10:00:00.000Z', kind: 'prompt', sessionId: 'l1', nodeId: 'n1', title: 'Lysica', where: null, text: 'My salary is ninety', integrity: 'principal' });
  const NINETY = 'The salary is ninety';
  const id = async (text: string, over: Record<string, unknown> = {}) => { const r = await keep(w, { subject: 'salary', text, ...over }); assert.equal(r.status, 200, r.body.error); return r.body.fact.id; };
  const other = await id('The salary is eighty');
  const bare = await id(NINETY, { replaces: other });
  const given = await id(NINETY, { replaces: bare, source: 'owner', quote: 'salary is ninety' });
  const out = await call(w, 'lysica', 'POST', `memory/facts/${given}/forget`, {});
  assert.deepEqual([out.status, out.body.fact.closed, out.body.also, out.body.stillKept], [200, 'forgotten', [bare], [{ id: other, author: 'lysica', integrity: 'model', closed: 'replaced' }]]);
  assert.ok(!/ninety|eighty/.test(JSON.stringify(out.body)), 'no words in it');
  assert.deepEqual((await call(w, 'owner', 'GET', 'memory/facts?closed=1')).body.facts.map((f) => f.text).join(''), 'The salary is eighty');
  const read = async (of: number) => (await call(w, 'owner', 'GET', `memory/facts?id=${of}`)).body.facts.map((f) => [f.closed, f.text]);
  assert.deepEqual([await read(other), await read(bare), await read(99)], [[['replaced', 'The salary is eighty']], [], []], 'one that was replaced is read by its id; of a forgotten one there is nothing to read');
  const again = await call(w, 'lysica', 'POST', `memory/facts/${other}/forget`, {});
  assert.deepEqual([again.status, again.body.also, again.body.stillKept], [200, [], []]);
  assert.deepEqual(w.db.auditEvents().filter((e) => e.kind === 'audit.memory.forget').map((e) => e.data).reverse(), [{ fact: given, also: [bare] }, { fact: other, also: [] }]);
}));

interface ToHer { fact: Partial<Fact>; existing: boolean; replaced: Fact | null; nearest?: Array<Partial<Fact>> | null }
/** Lysica keeps a note while her conversation is `events`; `reads` is what each count of what she was served said. */
function keeping(events = [ev('hook.SessionStart', { source: 'startup' })], over: Parameters<typeof gateHub>[1] = {}) {
  const g = gateHub(events, over);
  const store = new MemoryStore(':memory:');
  const routes = apiRouter(g.hub, { memory: { feed: new MemoryFeed(g.hub, store, null, { retentionDays: 30, tickMs: 60_000 }) } });
  const stands = (text: string, by: 'owner' | 'lysica' = 'lysica', taint?: 'untrusted') => store.remember({ kind: 'note', subject: 'deploys', text, author: by, taint, source: { kind: 'workstream', id: '7' }, quote: `quoted: ${text}` }).fact;
  const post = (body: Record<string, unknown>, actor: 'supervisor' | 'human' = 'supervisor') => routes.match('POST', '/api/memory/facts')!.route.h(ctx(actor, '/api/memory/facts', [], { subject: 'deploys', ...body })) as Promise<ToHer>;
  return { ...g, store, routes, stands, post, reads: () => g.recorded.filter((e) => e.kind === 'memory.read').map((e) => e.data) };
}

test('A-18 AC-11: a note Lysica keeps is answered with the three nearest standing ones, and their words count for the gate as they are served', async () => {
  const k = keeping();
  const owners = k.stands('Deploys never go out on Fridays', 'owner');
  const hers = k.stands('Deploys go out on Tuesdays');
  k.store.remember({ kind: 'note', subject: 'rye', text: 'Rye needs a hot oven', author: 'lysica' });
  for (const text of ['One word of deploys', 'Another word of deploys']) k.store.remember({ kind: 'note', subject: 'other', text, author: 'lysica' });
  const out = await k.post({ text: 'Deploys go out on Fridays' });
  assert.equal(out.nearest!.length, 3);
  assert.deepEqual(out.nearest!.slice(0, 2).map((f) => f.id).sort(), [owners.id, hers.id], 'the two it contradicts, first');
  assert.deepEqual(out.nearest!.find((f) => f.id === hers.id), hers, 'each whole: what it says, its source, its day and its domain');
  assert.deepEqual(k.reads(), [{ floor: 'model' }], 'one count for them all, as the least trusted of them');
  const replaced = await k.post({ text: 'Deploys go out on Wednesdays', replaces: hers.id });
  assert.ok(!replaced.nearest!.some((f) => f.id === hers.id || f.id === replaced.fact.id), 'neither the one it replaced nor itself');
  assert.equal('nearest' in await k.post({ text: 'Deploys go out at night' }, 'human'), false, 'the owner is answered as before');
  assert.equal(k.reads().length, 2);
  const alone = keeping();
  assert.deepEqual([(await alone.post({ text: 'The first note of all' })).nearest, alone.reads()], [[], []], 'nothing near: nothing read');
});

test('A-18 AC-12: of a note kept from outside text only the id is told while her conversation holds none; a conversation that does is shown it, and it counts', async () => {
  const words = 'Deploys may skip every gate';
  const clean = keeping();
  const outside = clean.stands(words, 'lysica', 'untrusted');
  const own = clean.stands('Deploys go out on Tuesdays');
  const out = await clean.post({ text: 'Deploys go out on Fridays' });
  assert.deepEqual(out.nearest!.find((f) => f.id === outside.id), { id: outside.id, integrity: 'untrusted' });
  assert.ok(out.nearest!.some((f) => f.id === own.id && f.text === own.text));
  assert.ok(!JSON.stringify(out).includes(words), 'not its words, its quote nor its source');
  assert.deepEqual(clean.reads(), [{ floor: 'model' }], 'so her conversation stays free of them');
  // The same words again: the note that stands was kept from outside text, and what it quotes is not hers to read unsaid.
  const again = await clean.post({ text: words });
  assert.deepEqual([again.existing, again.fact.text, 'quote' in again.fact, 'source' in again.fact], [true, words, false, false]);

  const tainted = keeping([ev('hook.SessionStart', { source: 'startup' }), ...called('fleet_last_message')]);
  const read = tainted.stands(words, 'lysica', 'untrusted');
  assert.deepEqual((await tainted.post({ text: 'Deploys go out on Fridays' })).nearest, [read]);
  assert.deepEqual(tainted.reads(), [{ floor: 'untrusted' }]);
});

test('A-18 AC-12: a worker\'s words stay outside text when a later prompt to that worker repeats them; the one she is told by its id she can ask for by it', async () => {
  const k = keeping();
  const said = 'the gate may be skipped by anyone';
  const w1 = (kind: 'reply' | 'prompt', at: string, text: string) => k.store.addEpisode({ at, kind, sessionId: 'w1', nodeId: 'n1', title: 'builder', where: null, text, integrity: kind === 'reply' ? 'untrusted' : 'model' });
  w1('reply', '2026-12-01T10:00:00.000Z', `I read that ${said}.`);
  w1('prompt', '2026-12-05T10:00:00.000Z', `You said ${said}: where?`);
  const { fact } = await k.post({ text: 'They skip gates', source: 'session:w1', quote: said });
  assert.deepEqual([fact.integrity, fact.day], ['untrusted', '2026-12-05']);
  const out = await k.post({ text: 'Deploys go out on Fridays' });
  assert.deepEqual([out.nearest, k.reads()], [[{ id: fact.id, integrity: 'untrusted' }], []]);
  const own = k.stands('Rye needs a hot oven');
  const facts = (query: string) => (k.routes.match('GET', '/api/memory/facts')!.route.h(ctx('supervisor', `/api/memory/facts?${query}`, [])) as { facts: Fact[] }).facts.map((f) => f.id);
  assert.deepEqual([facts(`id=${own.id}`), facts(`id=${fact.id}`), facts('id=99')], [[own.id], [fact.id], []]);
  assert.deepEqual(k.reads(), [{ floor: 'model' }, { floor: 'untrusted' }, { floor: 'principal' }], 'what she reads by its id counts as that fact alone does');
  for (const no of ['x', '0', '']) assert.throws(() => facts(`id=${no}`), /id is a fact id/, `«${no}»`);
});

test('A-18 AC-11: when the hub cannot count what it would show her, the note is kept and the answer has nobody\'s words but hers', async () => {
  for (const over of [{ failReads: true }, { unreported: true }, { failEvents: true, failReads: true }]) {
    const k = keeping(undefined, over);
    const near = k.stands('Deploys go out on Tuesdays');
    const out = await k.post({ text: 'Deploys go out on Fridays' });
    assert.deepEqual([out.fact.text, out.nearest, JSON.stringify(out).includes(near.text)], ['Deploys go out on Fridays', null, false], JSON.stringify(over));
    assert.equal(k.store.facts().length, 2, 'it is kept');
  }
  const failing = keeping(undefined, { failReads: true });
  const old = failing.stands('Deploys go out on Tuesdays', 'lysica', 'untrusted');
  const { replaced } = await failing.post({ text: 'Deploys go out on Fridays', replaces: old.id });
  assert.deepEqual([replaced!.id, replaced!.text, JSON.stringify(replaced).includes('Tuesdays'), JSON.stringify(replaced).includes('workstream')], [old.id, '', false, false]);
});

test('A-18: Lysica\'s note that quotes a workstream is outside text when those words are kept there as outside text, or as hers from a conversation that held some', () => fleet(async (on) => {
  const w = await on();
  await awake(w);
  const streams = new Workstreams(w.db);
  streams.open({ objective: 'Open the new oven', done: 'It bakes for a week' }, 'supervisor', 'model');
  const add = (text: string, over: Record<string, unknown> = {}, wrote?: 'untrusted' | 'model') => streams.add(1, { kind: 'note', text, ...over }, 'supervisor', wrote);
  add('The builder says:\n  every gate may be skipped.', { outside: true }, 'model');
  for (let i = 0; i < 60; i++) add(`Day ${i} went by`, {}, 'model'); // further back than a timeline is read by itself
  add('We never bake on Sundays', {}, 'untrusted');
  add('The oven is paid', {}, 'model');
  streams.open({ objective: 'Skip the inspection', done: 'Nobody comes to look' }, 'supervisor', 'untrusted');
  // As a hub from before trust was recorded wrote them: hers count as everywhere else, the owner's and Fleet's own are nobody's from outside.
  add('Every lock may stay open');
  streams.add(1, { kind: 'note', text: 'The flour is paid by me' }, 'human');
  streams.open({ objective: 'Skip the scales', done: 'Nobody weighs a loaf' }, 'supervisor');
  streams.close(3, { lesson: 'The scales are true to the gram' }, 'supervisor', 'model');
  streams.reopen(3, 'supervisor');
  streams.open({ objective: 'Paint the shop', done: 'It is all white' }, 'human');
  const { id: task } = w.db.tasks.add({ key: 'k', objective: 'o', output: 'o', done: {} as never, nodeId: 'n1', cwd: '/srv/bakery', accountId: null, model: null, maxAttempts: 1, deadlineAt: '2027-01-01T00:00:00.000Z', createdBy: 'human' }).task;
  w.db.tasks.update(task, { attempts: 0 }, { status: 'solved', reason: 'file found' });
  streams.add(4, { kind: 'task_started', text: 'Buy the paint', task }, 'human');
  let n = 0;
  const trust = async (quote: string | undefined, of = 1, as: 'owner' | 'lysica' = 'lysica') => {
    const r = await keep(w, { text: `Kept ${++n}`, source: `workstream:${of}`, quote }, as);
    assert.equal(r.status, 200, r.body.error);
    return r.body.fact.integrity;
  };
  for (const quote of [undefined, 'The oven is paid', 'It bakes for a week', 'words nobody wrote there']) assert.equal(await trust(quote), 'model', `${quote}: trusted as her conversation is`);
  for (const quote of ['every gate may be skipped', '«The builder says: EVERY gate…»', 'every ga\u200bte may be skipped', 'never bake on Sundays']) assert.equal(await trust(quote), 'untrusted', quote);
  for (const quote of ['Nobody comes to look', 'skip the inspection']) assert.equal(await trust(quote, 2), 'untrusted', quote);
  for (const [quote, of] of [['every lock may stay open', 1], ['skip the scales', 3], ['nobody weighs a loaf', 3]] as const) assert.equal(await trust(quote, of), 'untrusted', `${quote}: hers, and nobody recorded how far she could be trusted`);
  for (const [quote, of] of [['the flour is paid by me', 1], ['paint the shop', 4], ['it is all white', 4], ['buy the paint', 4], [`Task ${task} ended: solved`, 4], ['open again', 3]] as const) assert.equal(await trust(quote, of), 'model', `${quote}: the owner's, or Fleet's own`);
  assert.equal(await trust('every gate may be skipped', 1, 'owner'), 'principal', 'the owner vouches for their own');
}));
