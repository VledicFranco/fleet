// The owner's accounts on the Plugins page (E-5): in which domain each is shown, how one in a browser stands and what takes
// it further, the form that adds one, the switch of its browser, and removing one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { ConnectionInfo, FleetState, PluginState } from '@fleet/protocol';
import { calls, draw, hub, newPage, put, wait } from '../page.testkit.ts';
import { ui, wsManager } from '../data/index.ts';
import { Connections } from './Connections.tsx';
import { accountsIn, type BrowserAccount } from '../kit/index.ts';
import { byDomain, removalText, standing } from './place.ts';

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
  const beside = [bank({ title: 'The cards' }), bank({ title: 'The fund' })];
  assert.match(removalText(bank(), [], null), /stays in the browser «bank» on alpha: sign out there to end it\.$/);
  assert.match(removalText(bank({}, { agents: true }), [], null), /to end it\. Lysica can no longer start a session with it, nor restart or move a session she started with it\.$/);
  assert.match(removalText(bank({}, { agents: true }), beside, null), /Lysica may still use that browser, for The cards and The fund, and with it the login of The bank until you sign out there\.$/);
  assert.match(removalText(bank({}, { agents: true }), beside, 'pays-bills'), /until you sign out there\. pays-bills has it open now\.$/, 'it stays open for the others: the one inside is named all the same');
  // Closing it ends no session: the one that has it is named, whether the switch goes with the account or was closed before.
  for (const [agents, left] of [[true, []], [false, []], [false, beside]] as const) assert.match(removalText(bank({}, { agents }), left, 'pays-bills'), / she started with it\. pays-bills still has it open: stop that session to end its use now\.$/, String(agents));
});

/** The Plugins page over a hub with one plugin and `list` for its accounts in a browser. */
async function page(list: ConnectionInfo[], props: { connect?: string; edit?: string } = {}, open = false, health = 'ok') {
  newPage();
  const chat = { id: 'chat', info: { title: 'Chat', summary: 'Who waits', multiple: true, fields: [], tools: [] }, cards: [], instances: [{ id: 'c1', title: 'Family', enabled: true, words: 'kept', health, detail: null, at: null, nextAt: null, config: {}, secrets: [], domain: 'home' }] } as unknown as PluginState;
  const was = wsManager.getState();
  Object.assign(was, { domains: FILE, plugins: [chat], nodes: [{ id: 'n1', name: 'alpha', online: true }], sessions: [], events: [], loaded: true } as unknown as FleetState);
  hub.set('/api/connections', () => ({ connections: list, noDomain: 0, left: [] }));
  hub.set('/api/vault/profiles', () => ({ profiles: [{ nodeId: 'n1', name: 'bank', inUse: null, agents: open }] }));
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

test('a connection that asks to be tried again, tried from its own page, says of a failure what the tray says: refused, or that nothing came back; «Read now» answers nothing, and says that it was not read', async () => {
  for (const [health, label, refused, lost] of [['auth', 'Reconnect', 'Your answer did not go through', 'Your answer may not have arrived'], ...['stale', 'ok'].map((h) => [h, 'Read now', 'It was not read', 'It may not have been read'] as const)] as const) {
    const p = await page([], { edit: 'c1' }, false, health), was = globalThis.fetch;
    const says = () => { const t = ui.get().toasts.at(-1); return [t?.title, t?.body]; };
    try {
      assert.equal(p.text('connection-again')?.trim(), label, health);
      hub.set('/api/plugins/connections/c1/again', () => { throw new Error('it is switched off'); });
      await p.tap('connection-again');
      assert.deepEqual(says(), [refused, 'it is switched off'], health);
      put('fetch', async () => { throw new TypeError('Failed to fetch'); });
      await p.tap('connection-again');
      assert.deepEqual(says(), [lost, 'Fleet is out of reach: nothing came back.'], health);
    } finally { put('fetch', was); await p.close(); }
  }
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
  assert.ok(asked?.kind === 'confirm' && /signed in to everything in it, such as The bank and The cards\./.test(asked.body), JSON.stringify(asked));
  assert.equal(calls.some((c) => c.path.startsWith('/api/vault/profiles/')), false);
  await act(async () => { await asked.onConfirm(); });
  assert.deepEqual(calls.filter((c) => c.path === '/api/vault/profiles/n1/bank').map((c) => c.body), [{ agents: true }]);
  ui.close();
  await p.fire('connection-agents', 'onChange', { target: { checked: false } });
  assert.deepEqual(calls.filter((c) => c.path === '/api/vault/profiles/n1/bank').map((c) => c.body), [{ agents: true }, { agents: false }]);
  await p.close();
});

/** A session that has the browser «bank» on n1. */
const inside = { id: 's1', nodeId: 'n1', name: 'pays-bills', state: 'busy', browser: { profile: 'BANK' } };
const has = (...sessions: object[]) => act(async () => { Object.assign(wsManager.getState(), { sessions }); });

test('E-5 AC-3: removing an account while a session has its browser names that session, before the yes and after it, with what ends its use', async () => {
  const p = await page([bank({}, { agents: true, state: 'busy' })], { edit: 'b1' });
  await has({ ...inside, id: 's0', name: 'over', state: 'exited' }, { ...inside, id: 's2', name: 'elsewhere', nodeId: 'n2' }, inside);
  await p.tap('connection-remove');
  const asked = ui.get().dialog;
  const still = / still has it open: stop that session to end its use now\.$/;
  assert.ok(asked?.kind === 'confirm' && /pays-bills still has/.test(asked.body) && still.test(asked.body), JSON.stringify(asked));
  // Another one took it while the question stood: the last word is about that one.
  await has({ ...inside, name: 'reads-bills' });
  await act(async () => { await asked.onConfirm(); });
  assert.ok(calls.some((c) => c.path === '/api/connections/b1'));
  const told = ui.get().toasts.at(-1);
  assert.deepEqual([told?.title, /reads-bills still has/.test(told?.body ?? ''), still.test(told?.body ?? '')], ['The bank removed', true, true], told?.body);
  ui.close();
  await p.close();
});

test('E-5 AC-3: closing a browser to Lysica names the session that still has it', async () => {
  const p = await page([bank({}, { agents: true, state: 'busy' })], { edit: 'b1' });
  await has(inside);
  await p.fire('connection-agents', 'onChange', { target: { checked: false } });
  await wait(20);
  const told = ui.get().toasts.at(-1);
  assert.deepEqual([told?.title, /pays-bills still has it open: stop that session to end its use now\.$/.test(told?.body ?? '')], ['bank is yours alone', true], told?.body);
  await p.close();
});

test('E-5 AC-1: an account put into a browser that is open to Lysica already is asked about first, by its name and theirs, and added only on a yes', async () => {
  const p = await page([bank({}, { agents: true })], { connect: '_browser' }, true);
  for (const [field, value] of [['pf-title', 'The cards'], ['pf-kind', 'bank'], ['pf-purpose', 'what was paid by card'], ['pf-profile', 'BANK']]) await p.fire(field, 'onChange', type(value));
  const submit = async () => { await p.fire('browser-form', 'onSubmit', { preventDefault: () => undefined }); await wait(20); };
  const added = () => calls.filter((c) => c.body.title).map((c) => c.body.title);
  await submit();
  const asked = ui.get().dialog;
  assert.ok(asked?.kind === 'confirm' && /«BANK» on alpha, signed in to everything in it, such as The bank\. From your first login to The cards there, she can use that too\./.test(asked.body), JSON.stringify(asked));
  assert.deepEqual(added(), []);
  await act(async () => { await asked.onConfirm(); });
  assert.deepEqual(added(), ['The cards']);
  ui.close();
  // Another browser of that computer is closed to her: nothing to ask.
  await p.fire('pf-profile', 'onChange', type('cards'));
  await submit();
  assert.deepEqual([ui.get().dialog, added()], [null, ['The cards', 'The cards']]);
  await p.close();
});
