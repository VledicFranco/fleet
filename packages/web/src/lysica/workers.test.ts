// How the owner has workers managed that stand still, on her page (ADR-038): the switch, what counts, and what waits for their tap.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { WorkersPage } from '@fleet/protocol';
import { calls, draw, hub, newPage, refusal, wait } from '../page.testkit.ts';
import { actOf } from './chat.ts';
import { WorkerWishes } from './Workers.tsx';

beforeEach(newPage);
const page = (over: Partial<WorkersPage> = {}): WorkersPage => ({ on: true, notes: { hour: 0, day: 0 }, preferences: [{ id: 3, text: 'Ask me first.', quote: 'ask me', since: '1970-01-01T00:00:00Z' }], offers: [{ id: '4', text: 'End them yourself.', from: 'words', quote: 'end them', instead: 'Ask me first.' }], ...over });
const open = async (lost = false) => { const p = await draw(createElement(WorkerWishes, { lost })); await wait(20); return p; };
const sent = () => calls.filter((c) => c.path !== '/api/idle/page').map((c) => [c.path, c.body]);

test('what waits for the owner says whose words it rests on and what it would replace, and counts by one tap', async () => {
  hub.set('/api/idle/page', () => page());
  hub.set('/api/idle/offers/4', () => page({ offers: [], preferences: [{ id: 4, text: 'End them yourself.', since: '1970-01-01T00:00:00Z' }] }));
  const p = await open();
  assert.equal(p.text('lys-workers-waits'), '1 to confirm');
  assert.match(p.text('lys-offer')!, /End them yourself\..*You said: «end them».*In place of: «Ask me first\.»/);
  assert.match(p.text('lys-preference')!, /Ask me first\..*You said: «ask me»/);
  await p.tap('offer-count');
  await wait(20);
  assert.deepEqual([sent(), p.text('lys-offer')], [[['/api/idle/offers/4', { count: true }]], null]);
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
