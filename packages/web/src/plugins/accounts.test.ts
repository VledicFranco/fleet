// The owner's accounts on the Plugins page (E-5): in which domain each is shown, how one in a browser stands and what takes
// it further, the form that adds one, and removing one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { ConnectionInfo, FleetState, PluginState } from '@fleet/protocol';
import { calls, draw, hub, newPage, wait } from '../page.testkit.ts';
import { ui, wsManager } from '../data/index.ts';
import { Connections } from './Connections.tsx';
import { accountsIn, byDomain, removalText, standing, type BrowserAccount } from './place.ts';

const FILE = [{ id: 'bakery', name: 'The bakery' }, { id: 'home', name: 'Home' }];
const bank = (over: object = {}, reach: object = {}): BrowserAccount => ({ id: 'b1', title: 'The bank', kind: 'bank', domain: 'bakery', purpose: 'the balance', ...over, reach: { by: 'browser', nodeId: 'n1', node: 'alpha', profile: 'bank', agents: false, state: 'closed', ...reach } }) as BrowserAccount;

test('E-5 AC-3: accounts are shown by domain in the order of the owner\'s file, with those of a dropped domain and those in none after them; a fleet without domains tells none apart', () => {
  const items = [{ t: 'power', domain: 'home' }, { t: 'loose' }, { t: 'old', domain: 'sold' }, { t: 'till', domain: 'bakery' }, { t: 'none', domain: null }];
  assert.deepEqual(byDomain(items, FILE).map((g) => [g.name, g.items.map((i) => i.t)]), [['The bakery', ['till']], ['Home', ['power']], ['sold (not in your domains file)', ['old']], ['No domain', ['loose', 'none']]]);
  assert.deepEqual([byDomain(items, []).map((g) => [g.name, g.items.length]), byDomain(items, undefined).length, byDomain([], FILE), byDomain([], undefined)], [[[null, 5]], 1, [], []]);
});

test('E-5 AC-1: an account in a browser says how it stands and offers the one thing that takes it further; a way this page does not know is said to be one', () => {
  const at = (state: string) => { const s = standing(bank({}, { state })); return [s.tone, s.fix]; };
  assert.deepEqual(['unused', 'closed', 'ready', 'busy', 'away', 'gone', 'asleep'].map(at), [['needs-you', 'session'], ['quiet', 'open'], ['quiet', null], ['working', null], ['unknown', null], ['broken', null], ['unknown', null]]);
  assert.match(standing({ ...bank(), reach: { by: 'workflow' } } as never).says, /another way/);
  assert.deepEqual(accountsIn([bank(), bank({ id: 'b2' }, { profile: 'BANK' }), bank({ id: 'b3' }, { nodeId: 'n2' })], 'n1', 'Bank').map((a) => a.id), ['b1', 'b2']);
});

test('E-5 AC-3: before the owner says yes to a removal, it says that the login stays in the browser and whether Lysica still has that browser', () => {
  assert.match(removalText(bank(), []), /stays in the browser «bank» on alpha: sign out there to end it\.$/);
  assert.match(removalText(bank({}, { agents: true }), []), /Lysica can no longer use that browser\.$/);
  assert.match(removalText(bank({}, { agents: true }), [bank({ title: 'The cards' }), bank({ title: 'The fund' })]), /Lysica may still use that browser, for The cards and The fund\.$/);
});

/** The Plugins page over a hub with one plugin and `list` for its accounts in a browser. */
async function page(list: ConnectionInfo[], props: { connect?: string; edit?: string } = {}) {
  newPage();
  const chat = { id: 'chat', info: { title: 'Chat', summary: 'Who waits', multiple: true, fields: [], tools: [] }, cards: [], instances: [{ id: 'c1', title: 'Family', enabled: true, words: 'kept', health: 'ok', detail: null, at: null, nextAt: null, config: {}, secrets: [], domain: 'home' }] } as unknown as PluginState;
  const was = wsManager.getState();
  Object.assign(was, { domains: FILE, plugins: [chat], nodes: [{ id: 'n1', name: 'alpha', online: true }], sessions: [], events: [], loaded: true } as unknown as FleetState);
  hub.set('/api/connections', () => ({ connections: list, noDomain: 0, left: [] }));
  hub.set('/api/vault/profiles', () => ({ profiles: [{ nodeId: 'n1', name: 'bank', inUse: null, agents: false }] }));
  const p = await draw(createElement(Connections, { connect: null, edit: null, ...props }));
  await wait(20);
  return p;
}
const type = (value: string) => ({ target: { value } });

test('E-5 AC-3: the page lists a plugin\'s account and one in a browser together, each under its domain', async () => {
  const p = await page([bank(), { ...bank({ id: 'c1', title: 'twice' }), reach: { by: 'plugin' } } as never]);
  assert.match(p.text('accounts-of-bakery') ?? '', /^The bakery(?!.*Family).*The bank/);
  assert.match(p.text('accounts-of-home') ?? '', /^Home(?!.*The bank).*FamilyChat\. /);
  assert.equal(p.text('connection-twice'), null, 'one of a plugin is there once, as the socket has it');
  await p.close();
});

test('E-5 AC-1: the form asks for all it needs, fixes the domain to that of the accounts already in that browser, and sends no more than the owner wrote', async () => {
  const p = await page([bank()], { connect: '_browser' });
  const submit = () => p.fire('browser-form', 'onSubmit', { preventDefault: () => undefined });
  assert.match(p.text('browser-form') ?? '', /Still needs: Name/);
  await p.fire('pf-title', 'onChange', type(' The cards '));
  await p.fire('pf-kind', 'onChange', type('bank'));
  await p.fire('pf-domain', 'onChange', type('home'));
  await submit();
  assert.equal(calls.filter((c) => c.body.title).length, 0, 'not before it says what it is for');
  await p.fire('pf-purpose', 'onChange', type('what was paid by card'));
  await p.fire('pf-profile', 'onChange', type('not a name'));
  assert.match(p.text('browser-form') ?? '', /Use only letters/);
  await p.fire('pf-profile', 'onChange', type('Bank'));
  assert.deepEqual([p.props('pf-domain').value, p.props('pf-domain').disabled], ['bakery', true]);
  assert.match(p.text('pf-domain-note') ?? '', /^The bank is in that browser too/);
  await submit();
  assert.deepEqual(calls.filter((c) => c.body.title).map((c) => [c.path, c.body]), [['/api/connections', { title: 'The cards', kind: 'bank', purpose: 'what was paid by card', domain: 'bakery', nodeId: 'n1', profile: 'Bank' }]]);
  await p.close();
});

test('E-5 AC-1: a plugin\'s account takes its domain and what it is for on its own form', async () => {
  const p = await page([], { connect: 'chat' });
  await p.fire('pf-domain', 'onChange', type('home'));
  await p.fire('pf-purpose', 'onChange', type('the family group'));
  await p.fire('plugin-form', 'onSubmit', { preventDefault: () => undefined });
  assert.deepEqual(calls.filter((c) => c.body.plugin).map((c) => c.body), [{ plugin: 'chat', title: 'Chat', values: {}, purpose: 'the family group', domain: 'home' }]);
  await p.close();
});

test('E-5 AC-1: opening a browser to Lysica asks first, naming every account in it, and closing it does not', async () => {
  const p = await page([bank(), bank({ id: 'b2', title: 'The cards' })], { edit: 'b1' });
  await p.fire('connection-agents', 'onChange', { target: { checked: true } });
  const asked = ui.get().dialog;
  assert.ok(asked?.kind === 'confirm' && /signed in to everything in it: The bank and The cards\./.test(asked.body), JSON.stringify(asked));
  assert.equal(calls.some((c) => c.path.startsWith('/api/vault/profiles/')), false);
  await act(async () => { await asked.onConfirm(); });
  assert.deepEqual(calls.filter((c) => c.path === '/api/vault/profiles/n1/bank').map((c) => c.body), [{ agents: true }]);
  ui.close();
  await p.fire('connection-agents', 'onChange', { target: { checked: false } });
  assert.deepEqual(calls.filter((c) => c.path === '/api/vault/profiles/n1/bank').map((c) => c.body), [{ agents: true }, { agents: false }]);
  await p.close();
});
