// The owner's accounts in a browser (E-5): what is kept of one and what is refused, that a browser is one domain's, how each
// stands, and what removing one ends.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NodeInfo, SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { Db } from '../store/index.ts';
import { BrowserAccounts, Connections, placeAsked, without } from './index.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-accounts-'));
const dbs: Db[] = [];
after(() => { for (const db of dbs) db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const refuses = (status: number, words: RegExp) => (e: unknown) => e instanceof HttpError && e.status === status && words.test(e.message);
const domains = [{ id: 'bakery' }, { id: 'home' }];
function ground() {
  const at = fs.mkdtempSync(path.join(dir, 'w'));
  const db = new Db(at);
  dbs.push(db);
  const nodes = new Map([['n1', { id: 'n1', name: 'alpha', online: true }], ['n2', { id: 'n2', name: 'beta', online: true }]]) as unknown as Map<string, NodeInfo>;
  const sessions = new Map<string, SessionInfo>();
  const fleet = { db, nodes, sessions, handingOver: false };
  const file = { domains };
  const b = new BrowserAccounts(fleet, () => file.domains);
  const holds = (id: string, profile: string, state: SessionInfo['state'] = 'idle') => sessions.set(id, { id, nodeId: 'n1', state, browser: { profile } } as SessionInfo);
  const state = (id: string) => { const r = b.accounts().accounts.find((a) => a.id === id)!.reach; return r.by === 'browser' && r.state; };
  return { b, fleet, file, db, holds, state, raw: db.state('connections.browser', (v) => v as Record<string, unknown>) };
}
const bank = { title: ' The bank ', kind: 'bank', purpose: 'the balance of the bakery', domain: 'bakery', nodeId: 'n1', profile: 'Bank' };

test('E-5 AC-1: an account in a browser keeps its domain, its kind, what it is for and where its login is; its grant is that browser\'s own switch, never a copy', () => {
  const { b, db, raw } = ground();
  const a = b.add({ ...bank, secret: 'x', values: { password: 'y' } });
  assert.deepEqual(a, { id: a.id, title: 'The bank', kind: 'bank', domain: 'bakery', purpose: bank.purpose, reach: { by: 'browser', nodeId: 'n1', node: 'alpha', profile: 'Bank', agents: false, state: 'unused' } });
  assert.deepEqual(Object.keys(raw.get(a.id)!).sort(), ['createdAt', 'domain', 'id', 'kind', 'nodeId', 'profile', 'purpose', 'title'], 'nothing else of the request is kept');
  db.profiles.setAgents('n1', 'bank', 'bank', true);
  assert.deepEqual(b.accounts().accounts.map((x) => x.reach.by === 'browser' && x.reach.agents), [true]);
  // Kept by the next hub on the same data, and what a later release wrote there stays through a change.
  raw.set(a.id, { ...raw.get(a.id), kind: 'loyalty', colour: 'red' });
  assert.deepEqual(b.change(a.id, { title: 'Bank two' }), { account: { ...a, title: 'Bank two', kind: 'other', reach: { ...a.reach, agents: true } }, changed: ['title'], moved: [] });
  assert.deepEqual([raw.get(a.id)?.kind, raw.get(a.id)?.colour], ['loyalty', 'red']);
});

test('E-5 AC-1: what the owner adds is refused with what is wrong in it, so that nothing Lysica could not read is ever kept', () => {
  const { b, fleet, raw } = ground();
  for (const [over, status, words] of [
    [{ title: ' ' }, 400, /name is missing/], [{ title: 'x'.repeat(61) }, 400, /at most 60/], [{ kind: 'casino' }, 400, /kind is one of mail/],
    [{ purpose: undefined }, 400, /what it is for is missing/], [{ purpose: 'x'.repeat(161) }, 400, /at most 160/], [{ purpose: 'bills ❤️' }, 400, /U\+FE0F/], [{ purpose: 'a <b>' }, 400, /U\+003C/],
    [{ domain: 'sold' }, 400, /it has bakery, home/], [{ domain: 7 }, 400, /no such domain/], [{ profile: '../x' }, 400, /browser's name/], [{ nodeId: 'n9' }, 404, /computer/],
  ] as const) assert.throws(() => b.add({ ...bank, ...over }), refuses(status, words), JSON.stringify(over));
  assert.equal(raw.count(), 0);
  const a = b.add(bank), kept = raw.get(a.id);
  fleet.handingOver = true;
  for (const write of [() => b.add(bank), () => b.change(a.id, { title: 'x' }), () => b.remove(a.id)]) assert.throws(write, refuses(503, /taking over/), String(write));
  assert.deepEqual([raw.count(), raw.get(a.id)], [1, kept]);
});

test('E-5 AC-1: a browser is one domain\'s: another domain\'s account is refused there, and a new domain takes all of them along', () => {
  const { b, raw } = ground();
  const a = b.add(bank), beside = b.add({ ...bank, title: 'The cards', profile: 'BANK' }), other = b.add({ ...bank, title: 'Elsewhere', nodeId: 'n2', domain: 'home' });
  // The refusal names the older of the two. Added within one millisecond they are the same age, and a random id decides: the cards came later.
  raw.set(beside.id, { ...raw.get(beside.id), createdAt: new Date(Date.parse(String(raw.get(a.id)!.createdAt)) + 1000).toISOString() });
  for (const domain of ['home', null, 'default']) assert.throws(() => b.add({ ...bank, domain }), refuses(409, /«The bank» is in that browser too, and in the domain bakery/), String(domain));
  assert.deepEqual(b.change(a.id, { domain: 'home' }).moved, [beside.id]);
  assert.deepEqual(new Map(b.accounts().accounts.map((x) => [x.id, x.domain])), new Map([[a.id, 'home'], [beside.id, 'home'], [other.id, 'home']]));
  assert.deepEqual(b.change(beside.id, { domain: '' }).moved, [a.id]);
  assert.throws(() => b.add(bank), refuses(409, /in no domain/));
  assert.throws(() => b.change(a.id, { purpose: null }), refuses(400, /missing/));
  assert.throws(() => b.change('b9', {}), refuses(404, /no such account/));
});

test('E-5 AC-1: an account put beside others takes their domain when it names none, also one the owner\'s file dropped since', () => {
  const { b, file } = ground();
  b.add(bank);
  assert.equal(b.add({ ...bank, title: 'The cards', domain: undefined }).domain, 'bakery');
  file.domains = [{ id: 'home' }];
  assert.equal(b.add({ ...bank, title: 'The fund' }).domain, 'bakery', 'as the page sends it: the field is fixed to theirs');
  file.domains = [];
  assert.equal(b.add({ ...bank, title: 'The loan', domain: undefined }).domain, 'bakery', 'no domains left, so the page has no field');
  assert.throws(() => b.add({ ...bank, profile: 'other' }), refuses(400, /it has none/), 'in a browser of its own it is no domain to pick');
  assert.throws(() => b.add({ ...bank, domain: null }), refuses(409, /in the domain bakery/), 'asked for none, it is refused');
});

test('E-5 AC-1: 40 accounts in a browser are the most there can be', () => {
  const { b, raw } = ground();
  for (let i = 0; i < 40; i++) b.add(bank);
  assert.throws(() => b.add(bank), refuses(409, /40 accounts/));
  b.remove(b.accounts().accounts[0].id);
  b.add(bank);
  assert.equal(raw.count(), 40);
});

test('E-5 AC-1: a name or a purpose shaped like a secret is refused and sent to the vault, for Lysica reads both', () => {
  const { b, raw } = ground();
  const a = b.add({ ...bank, purpose: 'where I change the password of the shop' }), kept = raw.get(a.id);
  const token = `ghp_${'a1'.repeat(12)}`;
  for (const text of ['password: hunter22', `the shop ${token}`]) for (const over of [{ title: text }, { purpose: text }]) {
    assert.throws(() => b.add({ ...bank, ...over }), (e) => refuses(400, /keep it in the vault/)(e) && !(e as Error).message.includes(text), JSON.stringify(over));
    assert.throws(() => b.change(a.id, over), refuses(400, /keep it in the vault/));
  }
  assert.deepEqual([raw.count(), raw.get(a.id)], [1, kept]);
});

test('E-5 AC-1: what a change made different is told by name, never what only came back as it was', () => {
  const { b } = ground();
  const a = b.add(bank), whole = { title: 'The bank', kind: 'bank', domain: 'bakery', purpose: bank.purpose };
  assert.deepEqual([b.change(a.id, whole).changed, b.change(a.id, { ...whole, purpose: 'x' }).changed, b.change(a.id, { title: 'A', kind: 'shop', domain: null }).changed], [[], ['purpose'], ['title', 'kind', 'domain']]);
});

test('E-5 AC-2: how an account in a browser stands is what decides whether Lysica can use it now, and a browser only opened by the switch was never used', () => {
  const { b, db, fleet, holds, state } = ground();
  const { id } = b.add(bank);
  db.profiles.setAgents('n1', 'bank', 'bank', true);
  assert.equal(state(id), 'unused', 'the switch puts the browser on record; nobody was in it');
  holds('s1', 'bank', 'exited');
  assert.equal(state(id), 'ready', 'a session that had it is seen');
  fleet.sessions.clear();
  db.profiles.ensure('n1', 'bank', 'bank');
  assert.equal(state(id), 'ready');
  holds('s1', 'BANK');
  assert.equal(state(id), 'busy');
  fleet.nodes.set('n1', { ...fleet.nodes.get('n1')!, online: false });
  assert.equal(state(id), 'away');
  db.profiles.setAgents('n1', 'bank', 'bank', false);
  assert.equal(state(id), 'closed');
  fleet.nodes.delete('n1');
  assert.equal(state(id), 'gone');
});

test('E-5 AC-3: removing the last account of a browser closes that browser to Lysica; one with another account in it stays open', async () => {
  const { b, db } = ground();
  const a = b.add(bank), beside = b.add({ ...bank, title: 'The cards' });
  db.profiles.setAgents('n1', 'bank', 'Bank', true);
  assert.deepEqual([b.remove(a.id), db.profiles.get('n1', 'bank')?.agents], [{}, true]);
  assert.deepEqual([b.remove(beside.id), db.profiles.get('n1', 'bank')?.agents], [{ closed: { nodeId: 'n1', name: 'Bank' } }, false]);
  assert.deepEqual(b.accounts(), { accounts: [] });
  assert.throws(() => b.remove(a.id), refuses(404, /no such account/));
  const again = b.add(bank);
  assert.deepEqual(b.remove(again.id), {}, 'closed already: nothing more ended');
});

test('E-5 AC-3: the list is by domain, says how many are in none of the file\'s and what cannot be listed, and removes one wherever it is kept', async () => {
  const { b } = ground();
  let file = domains;
  const all = new Connections([without('vault-closed'), b], () => file);
  const a = b.add(bank);
  b.add({ ...bank, title: 'Loose', profile: 'loose', domain: null });
  b.add({ ...bank, title: 'Power', profile: 'power', domain: 'home' });
  const names = (domain?: string) => { const l = all.list(domain); assert.deepEqual(l.left, ['vault-closed']); return [l.connections.map((x) => x.title).sort(), l.noDomain]; };
  assert.deepEqual([names(), names('bakery'), names('home'), names('default')], [[['Loose', 'Power', 'The bank'], 1], [['The bank'], 1], [['Power'], 1], [['Loose'], 1]]);
  file = [{ id: 'bakery' }];
  assert.deepEqual(names('default'), [['Loose', 'Power'], 2], 'its domain left the file: it is found among those in none');
  assert.equal(all.list('default').connections.find((x) => x.title === 'Power')?.domain, 'home', 'with the domain its record has');
  assert.throws(() => all.list('home'), refuses(400, /it has bakery/));
  assert.deepEqual(await all.remove(a.id), { account: a });
  await assert.rejects(all.remove(a.id), refuses(503, /vault is not open/), 'not here, and what the vault holds is not known');
  await assert.rejects(new Connections([b], () => file).remove(a.id), refuses(404, /no such account/));
});

test('E-5 AC-1: the domain an account has already is taken back as it is, also after the owner\'s file dropped it', () => {
  assert.deepEqual(placeAsked({ domain: 'sold' }, domains, 'sold'), { domain: 'sold' });
  assert.throws(() => placeAsked({ domain: 'sold' }, domains, 'home'), refuses(400, /it has bakery, home/));
  assert.throws(() => placeAsked({ domain: 'sold' }, []), refuses(400, /it has none/));
  assert.deepEqual([placeAsked({}, domains), placeAsked({ domain: 'default', purpose: '  ' }, domains)], [{}, { domain: null, purpose: null }]);
});
