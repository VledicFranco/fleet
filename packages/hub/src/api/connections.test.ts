// The routes of the owner's accounts as one list (E-5): who may read and write it, what is audited and what never is, over
// a real hub with plugins, a vault and a stand-in computer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { definePlugin, z } from '@fleet/plugin-kit';
import { DomainsFile, type ConnectionInfo, type ConnectionList, type SessionInfo } from '@fleet/protocol';
import { Vault } from '@fleet/vault';
import { loadSecrets } from '../auth/index.ts';
import { PluginHost } from '../plugins/index.ts';
import { closeAll, owner, world } from './world.testkit.ts';

const domains = { file: '/etc/domains.json', ...DomainsFile.parse({ domains: [{ id: 'bakery', name: 'The bakery', folders: [{ path: '/srv/shop' }] }, { id: 'home', name: 'Home', folders: [{ path: '/srv/home' }] }] }) };
const bank = { title: 'The Corner Bank', kind: 'bank', purpose: 'the balance of the shop', domain: 'bakery', nodeId: 'n1', profile: 'bank' };

/** The least a plugin with a secret can be. */
const thing = definePlugin<Record<string, never>, Record<string, never>>({
  manifest: { api: 1, id: 'thing', title: 'Thing', summary: 's', icon: 'pin', multiple: true, hosts: ['api.thing.example'], links: [], fields: [{ name: 'token', label: 'Token', kind: 'secret', required: true }] },
  config: z.object({}), data: z.object({}), everyMs: 60_000, async refresh(ctx) { ctx.save({}); }, cards: () => [],
});
const till = { plugin: 'thing', title: 'Till', values: { token: 'secret-here' } };

/** `plugins` false: a hub that runs without them. */
async function ground(plugins = true) {
  let host: PluginHost | null = null, vault: Vault | null = null;
  const w = await world(undefined, null, undefined, { domains }, { plugins: (db, dir) => {
    if (!plugins) return { host: null, problem: 'switched off' };
    vault = new Vault(dir, crypto.randomBytes(32));
    host = new PluginHost({ plugins: [thing], db, vault, tell: () => {}, read: async () => ({ items: [] }), log: () => {}, stagger: () => 0 });
    return { host };
  } });
  (host as PluginHost | null)?.serve();
  const node = await w.node('exited', { accounts: [{ id: 'a2', status: 'ready' }], results: { 'session.spawn': { id: 's-n1', nodeId: 'n1', accountId: 'a2', name: 'w', cwd: '/srv/shop', role: 'worker', state: 'idle', createdAt: 't', updatedAt: 't', cols: 80, rows: 24, autoRotate: false, grant: 'observe' } satisfies SessionInfo } });
  const { base, cookie } = await owner(w);
  const { apiToken } = loadSecrets(w.dir, {}).secrets;
  const as = (headers: Record<string, string>) => async (method: string, route: string, body?: unknown) => {
    const r = await fetch(`http://${base}${route}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  };
  const mine = as({ cookie }), hers = as({ authorization: `Bearer ${apiToken}` });
  const list = async (by = mine, q = '') => (await by('GET', `/api/connections${q}`)).body as unknown as ConnectionList;
  const audited = () => w.db.recentEvents(500).filter((e) => /^audit\.(connection|plugin|vault)\./.test(e.kind)).map((e) => [e.kind, e.actor, e.data] as const);
  const done = () => closeAll(() => node.close(), () => host?.standby(), () => vault?.close(), () => w.done());
  return { w, node, mine, hers, stranger: as({}), list, audited, done, secrets: () => vault!.list().length };
}

test('E-5 AC-1: the owner adds an account of a plugin and one in a browser, each with its domain and what it is for, and the log has neither a name nor a purpose nor a secret', async () => {
  const g = await ground();
  try {
    const made = await g.mine('POST', '/api/plugins/connections', { ...till, domain: 'bakery', purpose: 'what was sold today' });
    const added = await g.mine('POST', '/api/connections', { ...bank, token: 'secret-bank' });
    assert.deepEqual([made.status, added.status], [200, 200], JSON.stringify([made.body, added.body]));
    const byId = new Map((await g.list()).connections.map((c) => [c.id, c]));
    assert.deepEqual([byId.get(String(made.body.id))?.purpose, byId.get(String(made.body.id))?.domain, byId.get(String(made.body.id))?.reach.by], ['what was sold today', 'bakery', 'plugin']);
    assert.deepEqual(byId.get(String(added.body.id)), { id: added.body.id, title: bank.title, kind: 'bank', domain: 'bakery', purpose: bank.purpose, reach: { by: 'browser', nodeId: 'n1', node: 'n1', profile: 'bank', agents: false, state: 'unused' } });
    // Each is changed where it is kept.
    assert.equal((await g.mine('POST', `/api/plugins/connections/${made.body.id}`, { domain: 'home', purpose: 'what the shop sold' })).status, 200);
    assert.equal((await g.mine('POST', `/api/connections/${added.body.id}`, { domain: null, title: 'Bank' })).status, 200);
    assert.deepEqual((await g.list()).connections.map((c) => [c.title, c.domain]).sort(), [['Bank', null], ['Till', 'home']]);
    assert.deepEqual(g.audited().sort(), [
      ['audit.connection.add', 'human', { connection: added.body.id, kind: 'bank', domain: 'bakery' }],
      ['audit.connection.update', 'human', { connection: added.body.id, kind: 'bank', domain: null, changed: ['title', 'domain'] }],
      ['audit.plugin.connect', 'human', { plugin: 'thing', connection: made.body.id }],
      ['audit.plugin.update', 'human', { connection: made.body.id, changed: ['domain', 'purpose'], domain: 'home' }],
    ].sort());
    const said = JSON.stringify([g.audited(), await g.list(), (await g.mine('GET', '/api/plugins')).body]);
    assert.ok(!said.includes('secret-'), 'no secret is told to anybody');
    for (const word of ['Corner', 'balance', 'sold']) assert.ok(!JSON.stringify(g.audited()).includes(word), `${word} is not in the log`);
    // A domain the file does not have is refused by both, and nothing is kept.
    for (const [route, body] of [['/api/plugins/connections', { ...till, domain: 'sold' }], ['/api/connections', { ...bank, domain: 'sold' }]] as const) {
      const r = await g.mine('POST', route, body);
      assert.deepEqual([r.status, /it has bakery, home/.test(String(r.body.error))], [400, true], route);
    }
    assert.equal((await g.list()).connections.length, 2);
  } finally { await g.done(); }
});

test('E-5 AC-1: a new domain takes the other accounts of that browser along, and the log says which', async () => {
  const g = await ground();
  try {
    const add = async (over: object) => String((await g.mine('POST', '/api/connections', { ...bank, ...over })).body.id);
    const [one, two, apart] = [await add({}), await add({ title: 'The cards' }), await add({ title: 'The till', profile: 'till' })];
    assert.equal((await g.mine('POST', `/api/connections/${one}`, { domain: 'home' })).status, 200);
    assert.deepEqual(new Map((await g.list()).connections.map((c) => [c.id, c.domain])), new Map([[one, 'home'], [two, 'home'], [apart, 'bakery']]));
    assert.deepEqual(g.audited().filter(([k]) => k === 'audit.connection.update'), [['audit.connection.update', 'human', { connection: one, kind: 'bank', domain: 'home', changed: ['domain'], moved: [two] }]]);
  } finally { await g.done(); }
});

test('E-5 AC-2: Lysica reads the list, whole or of one domain, and writes none of it; nobody without a credential reads it', async () => {
  const g = await ground();
  try {
    const { id } = (await g.mine('POST', '/api/connections', bank)).body;
    assert.deepEqual((await g.list(g.hers)).connections.map((c) => c.purpose), [bank.purpose]);
    assert.deepEqual([(await g.list(g.hers, '?domain=home')).connections, (await g.list(g.hers, '?domain=bakery')).connections.length], [[], 1]);
    assert.equal((await g.hers('GET', '/api/connections?domain=nowhere')).status, 400);
    for (const [method, route] of [['POST', '/api/connections'], ['POST', `/api/connections/${id}`], ['DELETE', `/api/connections/${id}`]]) assert.equal((await g.hers(method, route, method === 'POST' ? bank : undefined)).status, 403, `${method} ${route}`);
    assert.equal((await g.stranger('GET', '/api/connections')).status, 401);
    assert.equal((await g.list()).connections.length, 1);
  } finally { await g.done(); }
});

test('E-5 AC-3: one call removes any account, with its secret; a browser no other account is in is closed to Lysica by it, who is then refused it', async () => {
  const g = await ground();
  try {
    const sold = String((await g.mine('POST', '/api/plugins/connections', till)).body.id);
    const at = String((await g.mine('POST', '/api/connections', bank)).body.id);
    assert.equal((await g.mine('POST', '/api/vault/profiles/n1/bank', { agents: true })).status, 200);
    assert.ok(g.secrets() > 0);
    const spawn = () => g.hers('POST', '/api/sessions', { nodeId: 'n1', cwd: '/srv/shop', browser: { profile: 'bank' } });
    assert.equal((await spawn()).status, 200, 'open to her while it is on the list');
    g.node.session('exited');
    await g.node.heard();
    assert.equal(((await g.list()).connections.find((c) => c.id === at) as ConnectionInfo).reach.by, 'browser');
    assert.equal((await g.mine('DELETE', `/api/connections/${at}`)).status, 200);
    assert.equal((await spawn()).status, 403, 'gone from the list, and its login with it');
    assert.equal((await g.mine('DELETE', `/api/connections/${sold}`)).status, 200);
    assert.deepEqual([await g.list(), await g.list(g.hers)], [{ connections: [], noDomain: 0, left: [] }, { connections: [], noDomain: 0, left: [] }]);
    assert.equal(g.secrets(), 0);
    assert.equal((await g.mine('DELETE', `/api/connections/${sold}`)).status, 404);
    assert.deepEqual(g.audited().map(([k]) => k).filter((k) => /remove|profile/.test(k)).sort(), ['audit.connection.remove', 'audit.plugin.remove', 'audit.vault.profile', 'audit.vault.profile']);
    assert.deepEqual(g.audited().find(([k, , d]) => k === 'audit.vault.profile' && d.agents === false)?.[2], { name: 'bank', agents: false });
  } finally { await g.done(); }
});

test('E-5 AC-3: a session that has the browser as its account is removed keeps it until it is stopped; no other start, restart or move of hers gets there', async () => {
  const g = await ground();
  try {
    const at = String((await g.mine('POST', '/api/connections', bank)).body.id);
    await g.mine('POST', '/api/vault/profiles/n1/bank', { agents: true });
    const spawn = () => g.hers('POST', '/api/sessions', { nodeId: 'n1', cwd: '/srv/shop', browser: { profile: 'bank' } });
    assert.equal((await spawn()).status, 200);
    g.node.session('idle', { browser: { profile: 'bank' }, grant: 'drive' });
    await g.node.heard();
    assert.equal((await g.mine('DELETE', `/api/connections/${at}`)).status, 200);
    assert.deepEqual((await g.list()).connections, []);
    const prompt = await g.hers('POST', '/api/sessions/s-n1/prompt', { text: 'go on' });
    assert.deepEqual([prompt.status, g.node.calls.filter((c) => c.method === 'session.kill').length], [200, 0], 'it was not stopped, and still does as she says');
    const move = await g.hers('POST', '/api/sessions/s-n1/handoff', { accountId: 'a2' });
    assert.deepEqual([(await spawn()).status, move.status], [403, 403], JSON.stringify(move.body));
    g.node.session('exited', { browser: { profile: 'bank' }, grant: 'drive' });
    await g.node.heard();
    const again = await g.hers('POST', '/api/sessions/s-n1/handoff', {});
    assert.deepEqual([(await spawn()).status, again.status], [403, 403], JSON.stringify(again.body));
  } finally { await g.done(); }
});

test('E-5 AC-3: a hub without plugins lists the accounts in a browser and says the others are not known, and never that one is not there', async () => {
  const g = await ground(false);
  try {
    await g.mine('POST', '/api/connections', bank);
    const l = await g.list(g.hers);
    assert.deepEqual([l.connections.length, l.left], [1, ['plugins-off']]);
    const r = await g.mine('DELETE', '/api/connections/c1');
    assert.deepEqual([r.status, /without plugins/.test(String(r.body.error))], [503, true]);
  } finally { await g.done(); }
});
