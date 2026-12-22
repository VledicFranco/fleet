// A worker's domain through its life (A-14, ADR-021): the hub's word over the computer's and the request's, kept through an
// edited file, handoffs, restarts and releases, taken back by the owner, and who may read what the file says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { DomainsFile, type DomainsReport, type FleetState, type HubToBrowser, type SessionInfo } from '@fleet/protocol';
import type { DomainsConfig } from '../domains/index.ts';
import { domainRoutes } from './domains.ts';
import { Router, type Ctx } from './router.ts';
import { NO_VAULT } from './vault.ts';
import { arrived, closeAll, owner, until, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;
const file = (bakery: string, home: string): DomainsConfig => ({ file: '/etc/domains.json', ...DomainsFile.parse({ domains: [
  { id: 'bakery', name: 'The bakery', folders: [{ path: bakery }], secrets: ['shop'] },
  { id: 'home', name: 'Home', folders: [{ path: home, node: 'n1' }], accounts: ['a2', 'nobody'] },
] }) });
/**
 * The hubs a failed assertion left running (an open server would hold the whole run up), and the data dirs the test's
 * hubs used. A test closes the hub it is done with itself, and `finally` closes its last one; whatever a failure skipped
 * is closed after each test, every hub and dir however the one before it fared.
 */
const open = new Set<World>();
const dirs = new Set<string>();
test.afterEach(async () => {
  const left = [...open];
  const used = [...dirs];
  dirs.clear();
  await closeAll(...left.map((w) => () => w.done(true)), ...used.map((dir) => () => fs.rmSync(dir, { recursive: true, force: true })));
});
async function start(domains?: DomainsConfig, dir?: string): Promise<World> {
  const w = await world(dir, null, undefined, { domains });
  dirs.add(w.dir);
  const started: World = { ...w, done: (keep) => { open.delete(started); return w.done(keep); } };
  open.add(started);
  return started;
}
const accounts = [{ id: 'a2', status: 'ready' }, { id: 'a3', status: 'ready' }];
const info = (over: Partial<SessionInfo>): SessionInfo => ({ id: 's-new', nodeId: 'n1', accountId: 'a2', name: 'w', cwd: '/srv/shop', role: 'worker', state: 'idle', createdAt: 't', updatedAt: 't', cols: 80, rows: 24, autoRotate: false, grant: 'observe', ...over });
const joined = (w: World) => w.db.recentEvents(500).filter((e) => e.kind === 'session.domain').map((e) => [e.sessionId, e.data.domain, e.actor]);
const records = (w: World) => [...w.db.state('domains.sessions', (v) => v as { domain: string }).all()].map(([id, k]) => [id, k.domain]);
const domainOf = (w: World, id = 's-n1') => w.hub.sessions.get(id)?.domain;
/** The stand-in computer's inventory reached the hub. */
const reported = (w: World) => until('the computer\'s sessions', () => w.hub.reported.has('n1'));
const listed = (w: World, id: string, yes = true) => until(`${id} ${yes ? 'listed' : 'gone'}`, () => w.hub.sessions.has(id) === yes);
/** A call in flight keeps its computer's link open when the hub goes to standby (for 5 s): what it says still arrives. */
async function callInFlight(w: World, n: Awaited<ReturnType<World['node']>>): Promise<void> {
  void w.hub.rpc('n1', 'workdirs.list', { query: '' }, 60_000).catch(() => undefined);
  await arrived(n, 'workdirs.list');
}
async function asOwner(w: World, method: string, route: string): Promise<{ status: number; body: unknown }> {
  const { base, cookie } = await owner(w);
  const r = await fetch(`http://${base}${route}`, { method, headers: { cookie } });
  return { status: r.status, body: await r.json() };
}
const get = (w: World, route: string) => asOwner(w, 'GET', route);
/** What `GET /api/domains` warns of. */
const warned = async (w: World) => ((await get(w, '/api/domains')).body as DomainsReport).warnings;
/** The request as the supervisor sends it. */
async function asSupervisor(w: World, method: string, route: string): Promise<number> {
  const { base } = await owner(w);
  const { apiToken } = JSON.parse(fs.readFileSync(path.join(w.dir, 'secrets.json'), 'utf8')) as { apiToken: string };
  return (await fetch(`http://${base}${route}`, { method, headers: { authorization: `Bearer ${apiToken}` } })).status;
}

test('A-14 AC-3: a session started in a domain\'s folder carries it, whatever the request and the computer say', async () => {
  const w = await start(file('/srv/shop', '/srv'));
  try {
    const n = await w.node('idle', { accounts, results: { 'session.spawn': info({ cwd: '/srv/shop/site', domain: 'home' }) } });
    const { base, cookie } = await owner(w);
    const post = await fetch(`http://${base}/api/sessions`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ nodeId: 'n1', accountId: 'a2', cwd: '/a/link', domain: 'home' }) });
    assert.equal((await post.json() as SessionInfo).domain, 'bakery', 'the folder its computer resolved decides, and the answer says so');
    assert.equal('domain' in n.calls.find((c) => c.method === 'session.spawn')!.params, false, 'the computer is not told');
    n.send({ t: 'session', session: info({ cwd: '/srv/shop/site', state: 'busy', domain: 'home' }) });
    n.send({ t: 'session', session: info({ id: 's-lysica', cwd: '/srv/shop', role: 'supervisor', domain: 'home' }) });
    n.send({ t: 'session', session: info({ id: 's-login', cwd: '/srv/shop', role: 'login' }) });
    await listed(w, 's-login');
    const st = (await get(w, '/api/fleet')).body as FleetState;
    assert.deepEqual(st.domains, [{ id: 'bakery', name: 'The bakery' }, { id: 'home', name: 'Home' }]);
    assert.deepEqual(Object.fromEntries(st.sessions.map((s) => [s.id, s.domain])), { 's-n1': 'default', 's-new': 'bakery', 's-lysica': undefined, 's-login': undefined });
    assert.deepEqual(joined(w), [['s-new', 'bakery', 'system']], 'said once, and never of a session in no domain');
  } finally { await w.done(); }
});

test('A-14 AC-2: without a domains file every worker is in the one built in', async () => {
  const w = await start();
  try {
    await w.node('idle', { accounts });
    await reported(w);
    const st = (await get(w, '/api/fleet')).body as FleetState;
    assert.deepEqual([st.domains, st.sessions[0].domain], [[], 'default']);
    assert.deepEqual((await get(w, '/api/domains')).body, { file: null, domains: [], warnings: [] });
    assert.deepEqual([joined(w), records(w)], [[], []]);
  } finally { await w.done(); }
});

test('a conversation stays in its domain when the file changes, also on another account; a new one follows the file', async () => {
  const w = await start(file('/w', '/srv'));
  await w.node('idle', { accounts });
  await reported(w);
  assert.equal(domainOf(w), 'bakery');
  await w.done(true);
  const r = await start(file('/srv', '/w'), w.dir);
  try {
    assert.equal(domainOf(r), 'bakery', 'while its computer is away');
    const n = await r.node('idle', { accounts, results: { 'session.handoff': info({ id: 's-n1', cwd: '/w', accountId: 'a3' }) } });
    await reported(r);
    assert.equal(domainOf(r), 'bakery', 'as its computer reports it');
    assert.equal((await r.hub.handoff('s-n1', 'a3', 'human')).domain, 'bakery', 'handed to another account');
    n.send({ t: 'session', session: info({ cwd: '/w' }) });
    await listed(r, 's-new');
    assert.equal(domainOf(r, 's-new'), 'home');
    assert.deepEqual(joined(r).sort(), [['s-n1', 'bakery', 'system'], ['s-new', 'home', 'system']], 'each joined once, the restart counted in');
    n.removed();
    await listed(r, 's-n1', false);
    assert.deepEqual(records(r), [['s-new', 'home']], 'the record goes with the session');
    n.forget();
    await listed(r, 's-new', false);
    assert.deepEqual(records(r), [], 'also when its computer only no longer lists it');
  } finally { await r.done(); }
});

test('a record of a session no hub lists any more goes when its computer says what it has; another computer\'s stays', async () => {
  const w = await start(file('/w', '/srv'));
  await w.done(true);
  const r = await start(file('/w', '/srv'), w.dir);
  try {
    const at = '2026-01-01T00:00:00.000Z';
    for (const [id, nodeId] of [['s-ghost', 'n1'], ['s-else', 'n2']]) r.db.state('domains.sessions', (v) => v).set(id, { domain: 'bakery', nodeId, at });
    r.hub.activate(); // it reads the records when it serves
    await r.node('idle', { accounts });
    await reported(r);
    await until('the record to go', () => !records(r).some(([id]) => id === 's-ghost'));
    assert.deepEqual(records(r), [['s-else', 'bakery'], ['s-n1', 'bakery']]);
  } finally { await r.done(); }
});

test('a mistake in the file is taken back: the hub names the sessions it left where the file no longer has them, and the owner lets the file decide', async () => {
  const w = await start(file('/srv/shop', '/w'));
  await w.node('idle', { accounts });
  await reported(w);
  assert.equal(domainOf(w), 'home');
  await w.done(true);
  const r = await start(file('/w', '/srv'), w.dir); // the file put right
  const said = 'the session w stays in home, and its folder /w is now in bakery: if home was a mistake, DELETE /api/sessions/s-n1/domain lets the file decide';
  try {
    assert.ok((await warned(r)).includes(said), 'also while its computer is away');
    const n = await r.node('idle', { accounts });
    n.send({ t: 'session', session: info({ id: 's-lysica', role: 'supervisor' }) });
    await listed(r, 's-lysica');
    assert.equal(domainOf(r), 'home', 'nothing moves by itself');
    assert.ok((await warned(r)).includes(said));

    assert.equal(await asSupervisor(r, 'DELETE', '/api/sessions/s-n1/domain'), 403);
    assert.equal((await asOwner(r, 'DELETE', '/api/sessions/s-none/domain')).status, 404);
    assert.equal((await asOwner(r, 'DELETE', '/api/sessions/s-lysica/domain')).status, 409, 'she works for every domain');
    assert.equal(domainOf(r), 'home');

    const { base, cookie } = await owner(r);
    const page = new WebSocket(`ws://${base}/ws`, { headers: { cookie } });
    const shown: unknown[] = [];
    const told: string[] = [];
    page.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as HubToBrowser;
      if (m.t === 'session') shown.push(m.session.domain);
      if (m.t === 'event') told.push(`${m.event.kind} ${m.event.sessionId}`);
    });
    await new Promise((resolve) => page.once('message', resolve)); // it has the fleet's state: from here on it hears every change
    const back = await asOwner(r, 'DELETE', '/api/sessions/s-n1/domain');
    assert.deepEqual([back.status, (back.body as SessionInfo).domain], [200, 'bakery']);
    await until('the open page to hear it', () => shown.includes('bakery') && told.length === 2);
    assert.deepEqual(told, ['session.domain s-n1', 'audit.domain s-n1'], 'and the events, as memory does');
    page.close();
    assert.deepEqual([domainOf(r), records(r)], ['bakery', [['s-n1', 'bakery']]]);
    assert.ok(!(await warned(r)).some((x) => x.includes('stays in')));
    const acts = r.db.recentEvents(500).filter((e) => e.kind === 'audit.domain');
    assert.deepEqual(acts.map((e) => [e.sessionId, e.actor, e.data]), [['s-n1', 'human', { from: 'home', to: 'bakery' }]], 'audited once, the refused ones not');
    assert.deepEqual(joined(r).sort(), [['s-n1', 'bakery', 'system'], ['s-n1', 'home', 'system']]);
  } finally { await r.done(true); }

  const last = await start(file('/srv/shop', '/srv'), w.dir);
  try {
    assert.equal(domainOf(last), 'bakery', 'what the owner let the file decide is on record like any other');
    assert.equal(((await asOwner(last, 'DELETE', '/api/sessions/s-n1/domain')).body as SessionInfo).domain, 'default');
    assert.deepEqual(records(last), [], 'in no domain\'s folder now: it joins the next one that lists it');
  } finally { await last.done(); }
});

test('a way back that cannot be written, or whose audit cannot, changes nothing', async () => {
  const w = await start(file('/srv/shop', '/w'));
  await w.node('idle', { accounts });
  await reported(w);
  await w.done(true);
  const r = await start(file('/w', '/srv'), w.dir);
  try {
    await r.node('idle', { accounts });
    await reported(r);
    const stored = (r.hub.domains as unknown as { stored: { set(id: string, v: unknown): void } }).stored;
    const { set } = stored;
    const addEvent = r.db.addEvent.bind(r.db);
    const broken: Array<[string, () => void]> = [
      ['its record', () => { stored.set = () => { throw new Error('database is locked'); }; }],
      ['its audit', () => { r.db.addEvent = (e) => { if (e.kind === 'audit.domain') throw new Error('disk full'); return addEvent(e); }; }],
    ];
    for (const [what, breaks] of broken) {
      breaks();
      assert.equal((await asOwner(r, 'DELETE', '/api/sessions/s-n1/domain')).status, 500, what);
      assert.deepEqual([domainOf(r), records(r), joined(r)], ['home', [['s-n1', 'home']], [['s-n1', 'home', 'system']]], `${what}: as it was`);
      stored.set = set;
      r.db.addEvent = addEvent;
    }
    assert.equal(((await asOwner(r, 'DELETE', '/api/sessions/s-n1/domain')).body as SessionInfo).domain, 'bakery', 'asked again, it goes');
    assert.deepEqual(records(r), [['s-n1', 'bakery']]);
    assert.equal(r.db.recentEvents(500).filter((e) => e.kind === 'audit.domain').length, 1);
  } finally { await r.done(); }
});

test('a session in no domain joins one when the file first lists its folder, and stays once its computer has reported it there', async () => {
  const w = await start(file('/srv', '/home/me'));
  await w.node('idle', { accounts });
  await reported(w);
  assert.deepEqual([domainOf(w), records(w)], ['default', []]);
  await w.done(true);
  const r = await start(file('/w', '/srv'), w.dir);
  r.hub.resumePending(); // main.ts: it serves
  assert.deepEqual([domainOf(r), records(r)], ['bakery', []], 'shown while its computer is away, and not on record yet');
  await r.node('idle', { accounts });
  await reported(r);
  assert.deepEqual(records(r), [['s-n1', 'bakery']]);
  await r.done(true);
  const last = await start(file('/srv', '/w'), w.dir);
  try {
    assert.equal(domainOf(last), 'bakery');
  } finally { await last.done(); }
});

test('a computer that comes back under another name: its sessions are in the domain of the name it has now', async () => {
  const on = (band: string, bakery: string): DomainsConfig => ({ file: '/etc/domains.json', ...DomainsFile.parse({ domains: [
    { id: 'band', name: 'The band', folders: [{ path: '/w', node: band }] },
    { id: 'bakery', name: 'The bakery', folders: [{ path: '/w', node: bakery }] },
  ] }) });
  const w = await start();
  await w.node('idle', { accounts, hello: { name: 'desktop' } });
  await reported(w);
  await w.done(true);
  const r = await start(on('desktop', 'laptop'), w.dir);
  try {
    r.hub.resumePending();
    assert.equal(domainOf(r), 'band', 'by the name Fleet last knew');
    await r.node('idle', { accounts, hello: { name: 'laptop' } });
    await reported(r);
    assert.deepEqual([domainOf(r), records(r)], ['bakery', [['s-n1', 'bakery']]]);
  } finally { await r.done(); }
});

test('a release: a hub on standby writes no domain, and the one that serves reads what the other wrote', async () => {
  const old = await start(file('/w', '/srv'));
  const n = await old.node('idle', { accounts, hold: ['workdirs.list'] });
  await reported(old);
  const next = await start(file('/srv', '/w'), old.dir); // started for its trial, with a file edited since
  try {
    n.send({ t: 'session', session: info({ cwd: '/w/x' }) });
    await listed(old, 's-new');
    await callInFlight(old, n);
    old.hub.standby();
    n.send({ t: 'session', session: info({ id: 's-late', cwd: '/w/late' }) });
    await listed(old, 's-late');
    assert.deepEqual([domainOf(old, 's-late'), records(old)], ['bakery', [['s-n1', 'bakery'], ['s-new', 'bakery']]], 'worked out, not written');
    assert.equal((await asOwner(old, 'DELETE', '/api/sessions/s-n1/domain')).status, 503, 'nor taken back here: the other hub has the records');
    n.send({ t: 'session.removed', sessionId: 's-new' });
    await listed(old, 's-new', false);
    assert.deepEqual(records(old), [['s-n1', 'bakery'], ['s-new', 'bakery']], 'nor deleted');
    const rows = next.db.state('registry.sessions', (v) => v as SessionInfo); // as an older hub writes them, without the domain
    for (const [id, s] of rows.all()) { delete s.domain; rows.set(id, s); }
    next.hub.activate();
    assert.deepEqual([domainOf(next), domainOf(next, 's-new')], ['bakery', 'bakery'], 'decided by the hub that had them first');
    next.hub.standby();
    old.db.state('domains.sessions', (v) => v).delete('s-n1');
    old.hub.activate();
    assert.deepEqual(old.hub.linkedNodes(), ['n1'], 'the link never closed, so no inventory will say its sessions again');
    assert.deepEqual(records(old), [['s-late', 'bakery'], ['s-n1', 'bakery'], ['s-new', 'bakery']], 'taken back, the old hub records what it knows');
  } finally { await old.done(true); await next.done(); }
});

test('a release taken back after the links closed: a session heard of only on standby is recorded once its computer, linked again, says it', async () => {
  const w = await start(file('/w', '/srv'));
  try {
    const n = await w.node('idle', { accounts, hold: ['workdirs.list'] });
    await reported(w);
    await callInFlight(w, n);
    w.hub.standby();
    const late = info({ id: 's-late', cwd: '/w/late' });
    n.send({ t: 'session', session: late });
    await listed(w, 's-late');
    n.close();
    await until('the link to close', () => !w.hub.reported.has('n1'));
    w.hub.activate();
    assert.deepEqual(records(w), [['s-n1', 'bakery']], 'the hub on standby kept nothing of it');
    const again = await w.node('idle', { accounts });
    again.send({ t: 'inventory', accounts: [], sessions: [info({ id: 's-n1', cwd: '/w' }), late] });
    await listed(w, 's-late');
    assert.deepEqual(records(w), [['s-late', 'bakery'], ['s-n1', 'bakery']]);
    assert.deepEqual(joined(w).sort(), [['s-late', 'bakery', 'system'], ['s-n1', 'bakery', 'system']], 'each joined once');
  } finally { await w.done(); }
});

test('domains that cannot be saved do not stop a hub from taking the port', async () => {
  const w = await start(file('/w', '/srv'));
  try {
    const n = await w.node('idle', { accounts, hold: ['workdirs.list'] });
    await reported(w);
    await callInFlight(w, n);
    w.hub.standby();
    w.db.state('domains.sessions', (v) => v).delete('s-n1');
    const stored = (w.hub.domains as unknown as { stored: { set(): void } }).stored;
    let tried = 0;
    stored.set = () => { tried++; throw new Error('database is locked'); };
    w.hub.activate();
    assert.deepEqual([tried, w.hub.handingOver, domainOf(w)], [1, false, 'bakery']);
  } finally { await w.done(); }
});

test('a hub that starts to serve logs the computers and accounts its file names and Fleet has never seen', async (t) => {
  const w = await start({ file: '/etc/domains.json', ...DomainsFile.parse({ domains: [{ id: 'band', name: 'The band', folders: [{ path: '/w', node: 'laptop' }], accounts: ['nobody'], secrets: ['shop'] }] }) });
  try {
    const log = t.mock.method(console, 'error', () => undefined);
    w.hub.resumePending();
    assert.deepEqual(log.mock.calls.map((c) => c.arguments.join(' ')), [
      '[fleet-hub] /etc/domains.json: band has a folder on the computer laptop, and no computer of Fleet has that name',
      '[fleet-hub] /etc/domains.json: band has the account nobody, and Fleet has none of that name',
    ]);
    log.mock.restore();
  } finally { await w.done(); }
});

test('a folder is warned of when its computer refuses it, or does not say in time, not when the computer is gone or too old to be asked', async () => {
  const domains = { file: '/etc/domains.json', ...DomainsFile.parse({ domains: [{ id: 'bakery', name: 'The bakery', folders: [{ path: '/w', node: 'n1' }] }] }) };
  const refusing = async (said: string) => {
    const w = await start(domains);
    try {
      const n = await w.node('idle', { accounts, refuse: { 'workdirs.resolve': said } });
      await reported(w);
      const warnings = await warned(w);
      assert.equal(n.calls.filter((c) => c.method === 'workdirs.resolve').length, 1, 'it was asked');
      return warnings;
    } finally { await w.done(); }
  };
  assert.deepEqual(await refusing('cwd does not exist: /w'), ['bakery has the folder /w on n1, which runs no session there: cwd does not exist: /w']);
  assert.deepEqual(await refusing('unknown method workdirs.resolve'), [], 'a computer of an older release');

  const w = await start(domains);
  try {
    const n = await w.node('idle', { accounts, hold: ['workdirs.resolve'] });
    await reported(w);
    const r = new Router();
    domainRoutes(r, w.hub, NO_VAULT, { askMs: 50, reportMs: 10_000 });
    const ask = async () => (await r.match('GET', '/api/domains')!.route.h({} as Ctx) as DomainsReport).warnings;
    const slow = ['n1 did not say in time what the folder /w is (if it is on a server, is that on?), and was asked about no other after it'];
    assert.deepEqual([await ask(), await ask()], [slow, slow], 'it took too long');
    assert.equal(n.held.length, 1, 'asked once: while it still looks, nobody asks it again');
    n.send({ t: 'rpc.result', id: n.held[0].id, ok: false, error: 'cwd does not exist: /w' });
    await until('it to be asked again', () => { void ask(); return n.held.length === 2; });
    const gone = warned(w);
    await until('the question of the hub itself', () => n.held.length === 3);
    n.close();
    assert.deepEqual(await gone, [], 'its link closed');
    await until('the computer to be away', () => !w.hub.linkedNodes().includes('n1'));
    assert.deepEqual(await warned(w), [], 'and away, it is not asked');
    assert.equal(n.held.length, 3);
  } finally { await w.done(); }
});

test('while a computer looks for a folder on a server that is off, report after report asks it nothing more', { timeout: 30_000 }, async (t) => {
  const w = await start({ file: '/etc/domains.json', ...DomainsFile.parse({ domains: [{ id: 'bakery', name: 'The bakery', folders: [{ path: '/srv/shop' }, { path: '/w' }] }] }) });
  try {
    const n = await w.node('idle', { accounts, hold: ['workdirs.resolve'] });
    await reported(w);
    const r = new Router();
    domainRoutes(r, w.hub, NO_VAULT); // with the hub's own limits, on a clock that is the test's
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
    for (const found = Date.now() + 30_000; Date.now() < found;) { // Windows takes 20 s or more to give up on a server
      const report = r.match('GET', '/api/domains')!.route.h({} as Ctx) as Promise<DomainsReport>;
      let done = false;
      void report.then(() => { done = true; });
      while (!done) {
        await new Promise((resolve) => setImmediate(resolve)); // what the link carries is heard before more time passes
        if (n.held.length) t.mock.timers.tick(500);
      }
      assert.deepEqual((await report).warnings, ['n1 did not say in time what the folder /srv/shop is (if it is on a server, is that on?), and was asked about no other after it']);
    }
    assert.equal(n.held.length, 1);
  } finally { t.mock.timers.reset(); await w.done(); }
});

test('what the file says is the owner\'s to read, with what Fleet does not have now', async () => {
  const domains = file('/srv/shop', '/w');
  const w = await start(domains);
  try {
    const n = await w.node('idle', { accounts, results: { 'workdirs.resolve': { cwd: '/mnt/shop' } } });
    await reported(w);
    const { status, body } = await get(w, '/api/domains');
    assert.equal(status, 200);
    assert.deepEqual(body, { ...domains, warnings: [
      'home has the account nobody, and Fleet has none of that name',
      'the vault is not open, so the secrets were not checked',
      'bakery has the folder /srv/shop, which on n1 is /mnt/shop (a link, a short name or other capitals): write that one, or its sessions are in another domain',
      'home has the folder /w, which on n1 is /mnt/shop (a link, a short name or other capitals): write that one, or its sessions are in another domain',
    ] });
    assert.deepEqual(n.calls.filter((c) => c.method === 'workdirs.resolve').map((c) => c.params.cwd), ['/srv/shop', '/w']);
    assert.equal(await asSupervisor(w, 'GET', '/api/domains'), 403, 'it names secrets Lysica may not know of');
    assert.equal(await asSupervisor(w, 'GET', '/api/fleet'), 200);
  } finally { await w.done(); }
});
