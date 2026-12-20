// A worker's domain through its life (A-14, ADR-021): the hub's word over the computer's and the request's, kept through an
// edited file, handoffs, restarts and releases, and who may read what the file says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DomainsFile, type FleetState, type SessionInfo } from '@fleet/protocol';
import type { DomainsConfig } from '../domains/index.ts';
import { arrived, owner, until, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;
const file = (bakery: string, home: string): DomainsConfig => ({ file: '/etc/domains.json', ...DomainsFile.parse({ domains: [
  { id: 'bakery', name: 'The bakery', folders: [{ path: bakery }], secrets: ['shop'] },
  { id: 'home', name: 'Home', folders: [{ path: home, node: 'n1' }], accounts: ['a2', 'nobody'] },
] }) });
/** The hubs a failed assertion left running: an open server would hold the whole run up. */
const open = new Set<World>();
test.afterEach(async () => {
  const left = [...open];
  for (const w of left) await w.done(true);
  for (const w of left) fs.rmSync(w.dir, { recursive: true, force: true });
});
async function start(domains?: DomainsConfig, dir?: string): Promise<World> {
  const w = await world(dir, null, undefined, { domains });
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
async function get(w: World, route: string): Promise<{ status: number; body: unknown }> {
  const { base, cookie } = await owner(w);
  const r = await fetch(`http://${base}${route}`, { headers: { cookie } });
  return { status: r.status, body: await r.json() };
}

test('a session started in a domain\'s folder carries it, whatever the request and the computer say (AC-3)', async () => {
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

test('without a domains file every worker is in the one built in (AC-2)', async () => {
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

test('a session in no domain joins one when the file first lists its folder, also while its computer is away, and then stays', async () => {
  const w = await start(file('/srv', '/home/me'));
  await w.node('idle', { accounts });
  await reported(w);
  assert.deepEqual([domainOf(w), records(w)], ['default', []]);
  await w.done(true);
  const r = await start(file('/w', '/srv'), w.dir);
  assert.deepEqual(records(r), [], 'a hub only started (a release on trial) writes nothing');
  r.hub.resumePending(); // main.ts: it serves
  assert.deepEqual([domainOf(r), records(r)], ['bakery', [['s-n1', 'bakery']]]);
  await r.done(true);
  const last = await start(file('/srv', '/w'), w.dir);
  try {
    assert.equal(domainOf(last), 'bakery');
  } finally { await last.done(); }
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
  const w = await start(file('/srv', '/w'));
  await w.node('idle', { accounts });
  await reported(w);
  await w.done(true);
  const r = await start(file('/w', '/srv'), w.dir);
  try {
    r.db.state('domains.sessions', (v) => v).delete('s-n1');
    const stored = (r.hub.domains as unknown as { stored: { set(): void } }).stored;
    stored.set = () => { throw new Error('database is locked'); };
    r.hub.activate();
    assert.equal(r.hub.handingOver, false);
    assert.equal(domainOf(r), 'bakery');
  } finally { await r.done(); }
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
      'bakery has the folder /srv/shop, which on n1 is a link to /mnt/shop: write that one, or its sessions are in another domain',
      'home has the folder /w, which on n1 is a link to /mnt/shop: write that one, or its sessions are in another domain',
    ] });
    assert.deepEqual(n.calls.filter((c) => c.method === 'workdirs.resolve').map((c) => c.params.cwd), ['/srv/shop', '/w']);
    const { base } = await owner(w);
    const { apiToken } = JSON.parse(fs.readFileSync(path.join(w.dir, 'secrets.json'), 'utf8')) as { apiToken: string };
    assert.equal((await fetch(`http://${base}/api/domains`, { headers: { authorization: `Bearer ${apiToken}` } })).status, 403, 'it names secrets Lysica may not know of');
    assert.equal((await fetch(`http://${base}/api/fleet`, { headers: { authorization: `Bearer ${apiToken}` } })).status, 200);
  } finally { await w.done(); }
});
