// How the owner has workers managed that stand still, on her page (ADR-038): the switch, what counts, and what waits for their tap.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { WorkersPage } from '@fleet/protocol';
import { ui, wsManager } from '../data/index.ts';
import { brought, calls, draw, hub, hubSocket, newPage, refusal, scrolls, wait } from '../page.testkit.ts';
import { actOf } from './chat.ts';
import { useWorkerWishes, WorkerWishes } from './Workers.tsx';

beforeEach(newPage);
const page = (over: Partial<WorkersPage> = {}): WorkersPage => ({ on: true, notes: { hour: 0, day: 0 }, preferences: [{ id: 3, text: 'Ask me first.', quote: 'ask me', since: '1970-01-01T00:00:00Z' }], offers: [{ id: '4', text: 'End them yourself.', from: 'words', quote: 'end them', instead: 'Ask me first.' }], ...over });
/** As her conversation holds it: what the hub has of it is read by the page around it. */
const Box = ({ lost }: { lost: boolean }) => createElement(WorkerWishes, { lost, wishes: useWorkerWishes() });
const open = async (lost = false) => { const p = await draw(createElement(Box, { lost })); await wait(20); return p; };
/** Past the moment for which a button takes no tap (UX.md rule 2). */
const still = () => wait(470);
const OFFER = { count: true, text: 'End them yourself.', instead: 'Ask me first.' };
const sent = () => calls.filter((c) => c.path !== '/api/idle/page').map((c) => [c.path, c.body]);

test('what waits for the owner says whose words it rests on and what it would replace, and counts by one tap', async () => {
  hub.set('/api/idle/page', () => page());
  hub.set('/api/idle/offers/4', () => page({ offers: [], preferences: [{ id: 4, text: 'End them yourself.', since: '1970-01-01T00:00:00Z' }] }));
  const p = await open();
  assert.equal(p.text('lys-workers-waits'), '1 to confirm');
  assert.match(p.text('lys-offer')!, /End them yourself\..*You said: «end them».*In place of: «Ask me first\.»/);
  assert.match(p.text('lys-preference')!, /Ask me first\..*You said: «ask me»/);
  await p.tap('offer-count');
  assert.deepEqual(sent(), [], 'a tap that was on its way as it came');
  await still();
  await p.tap('offer-count');
  await p.tap('offer-count');
  await wait(20);
  assert.deepEqual([sent(), p.text('lys-offer')], [[['/api/idle/offers/4', OFFER]], null], 'what they read of it goes with it, once');
  assert.match(p.text('lys-preference')!, /End them yourself\./);
  await p.close();
});

test('the owner adds one, changes one, takes one back and turns the notes off; what the hub refuses changes nothing', async () => {
  hub.set('/api/idle/page', () => page({ offers: [] }));
  hub.set('/api/idle/preferences', () => page({ offers: [] }));
  hub.set('/api/idle/preferences/3/take-back', () => { throw refusal('no such preference', 404); });
  hub.set('/api/idle/switch', () => page({ offers: [], on: false }));
  const p = await open();
  await p.tap('preference-change');
  assert.equal(p.props('preference-text').value, 'Ask me first.');
  await p.fire('preference-text', 'onChange', { target: { value: ' Ask me at weekends. ' } });
  await p.fire('preference-form', 'onSubmit', { preventDefault: () => undefined });
  await wait(20);
  await p.fire('preference-text', 'onChange', { target: { value: 'Keep tests green.' } });
  await p.fire('preference-form', 'onSubmit', { preventDefault: () => undefined });
  await wait(20);
  await still();
  await p.tap('preference-take-back');
  await wait(20);
  assert.notEqual(p.text('lys-preference'), null, 'refused: it still stands');
  await p.fire('lys-idle', 'onChange', { target: { checked: false } });
  await wait(20);
  assert.equal(p.props('lys-idle').checked, false);
  assert.deepEqual(sent(), [['/api/idle/preferences', { text: 'Ask me at weekends.', replaces: 3 }], ['/api/idle/preferences', { text: 'Keep tests green.' }], ['/api/idle/preferences/3/take-back', {}], ['/api/idle/switch', { on: false }]]);
  await p.close();
});

test('a hub from before it has no such list; with the hub away nothing of it takes a tap; what she did there reads in words', async () => {
  const none = await open();
  assert.equal(none.text('lys-workers'), null);
  await none.close();
  hub.set('/api/idle/page', () => page());
  const p = await open(true);
  assert.deepEqual(['offer-count', 'preference-take-back', 'lys-idle'].map((id) => p.props(id).disabled), [true, true, true]);
  await p.close();
  assert.deepEqual(['fleet_idle', 'fleet_idle_leave'].map((t) => actOf(`mcp__fleet__${t}`).label), ['Looked at who stands still', 'Left a worker as it is']);
});

test('an offer that comes in front, or reads otherwise, takes no tap that was meant for another; one that is over keeps its place a moment', async () => {
  const later = { id: '9', text: 'Move those out of usage.', from: 'decisions' as const }, mine = page().offers[0];
  let offers = [mine];
  hub.set('/api/idle/page', () => page({ offers }));
  hub.set('/api/idle/offers/4', () => page({ offers: [later] }));
  const line = hubSocket(), event = (id: number, kind: string) => line.says({ t: 'event', event: { id, at: '1970-01-01T00:00:00Z', kind, actor: 'system', data: {} } });
  wsManager.start();
  await line.opens({});
  const p = await open();
  await still();
  offers = [later, mine];
  await event(1, 'audit.card.answer');
  await wait(20);
  assert.match(p.text('lys-offer')!, /End them yourself/, 'it stays the first');
  offers = [later, { ...mine, instead: 'Never at night.' }];
  await event(2, 'audit.preference.link');
  await wait(20);
  await p.tap('offer-count');
  assert.deepEqual(sent(), [], 'they had not read what it would replace now');
  await still();
  await p.tap('offer-count');
  await wait(20);
  assert.deepEqual(sent(), [['/api/idle/offers/4', { ...OFFER, instead: 'Never at night.' }]]);
  assert.equal(p.props('offer-count').disabled, true, 'the place of the one that is over');
  await wait(950);
  await p.tap('offer-count');
  assert.equal(sent().length, 1, 'the next one moved up: not yet');
  await p.close();
  wsManager.stop();
});

test('a proposal that comes in scrolls nothing, also over a field they write in: what asks would move under a finger that is on its way, and take the tap (UX.md rule 2)', async () => {
  const mine = page().offers[0];
  let offers: typeof mine[] = [];
  hub.set('/api/idle/page', () => page({ offers }));
  const line = hubSocket(), comes = async (id: number) => { offers = [...offers, { ...mine, id: String(id) }]; await line.says({ t: 'event', event: { id, at: '1970-01-01T00:00:00Z', kind: 'audit.preference.link', actor: 'system', data: {} } }); await wait(20); assert.equal(p.text('lys-workers-waits'), `${id} to confirm`); return [...brought, ...scrolls]; };
  wsManager.start();
  await line.opens({});
  const p = await open();
  assert.deepEqual(await comes(1), []);
  await p.focus('preference-text');
  await p.fire('preference-text', 'onChange', { target: { value: 'Keep' } });
  assert.deepEqual(await comes(2), []);
  await p.close();
  wsManager.stop();
});

test('what did not go through is read again; without an answer the page says that nobody knows', async () => {
  let text = 'End them yourself.';
  hub.set('/api/idle/page', () => page({ offers: [{ ...page().offers[0], text }] }));
  hub.set('/api/idle/offers/4', () => { throw refusal('it reads otherwise now: read it again', 409); });
  const p = await open();
  await still();
  text = 'End them at once.';
  await p.tap('offer-count');
  await wait(20);
  assert.match(p.text('lys-offer')!, /End them at once/);
  assert.match(ui.get().toasts.at(-1)!.title, /does not count yet/);
  hub.set('/api/idle/offers/4', () => { throw new TypeError('Failed to fetch'); });
  await still();
  await p.tap('offer-count');
  await wait(20);
  assert.match(ui.get().toasts.at(-1)!.title, /^No answer: it may be done all the same$/);
  await p.close();
});

test('what the owner writes there is theirs: kept while the hub is away and over a panel that closes, each one apart, and gone once it is kept', async () => {
  hub.set('/api/idle/page', () => page({ offers: [] }));
  hub.set('/api/idle/preferences', () => page({ offers: [] }));
  const away = await open(true);
  assert.equal(away.props('preference-text').disabled, undefined);
  await away.fire('preference-text', 'onChange', { target: { value: 'Keep tests green.' } });
  await away.fire('preference-form', 'onSubmit', { preventDefault: () => undefined });
  assert.deepEqual(sent(), []);
  await away.close();
  const p = await open();
  assert.equal(p.props('preference-text').value, 'Keep tests green.');
  await p.tap('preference-change');
  assert.equal(p.props('preference-text').value, 'Ask me first.');
  await p.fire('preference-text', 'onChange', { target: { value: 'Ask me at weekends.' } });
  await p.fire('preference-form', 'onSubmit', { preventDefault: () => undefined });
  await wait(20);
  assert.equal(p.props('preference-text').value, 'Keep tests green.', 'the other one is still there');
  await p.fire('preference-form', 'onSubmit', { preventDefault: () => undefined });
  await wait(20);
  assert.equal(p.props('preference-text').value, '');
  assert.deepEqual(sent().map(([, body]) => body), [{ text: 'Ask me at weekends.', replaces: 3 }, { text: 'Keep tests green.' }]);
  await p.close();
});
