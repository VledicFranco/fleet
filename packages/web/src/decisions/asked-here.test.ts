// A session's own decision cards in its panel (AskedHere.tsx): the tray is covered there, and they are answered as in it.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { DecisionCard } from '@fleet/protocol';
import { wsManager as store } from '../data/index.ts';
import { calls, draw, newPage, put, wait } from '../page.testkit.ts';
import { AskedHere } from './index.ts';

const card = (id: string, sessionId: string | undefined, what: string, state = 'open') => ({
  id, what, why: 'Its tests pass.', undo: 'One click puts the old page back.', recommend: 'now', options: [{ id: 'now', label: 'Put it online', cost: 'a minute' }, { id: 'later', label: 'Wait', cost: 'nothing' }],
  asker: sessionId ? { kind: 'session', name: 'builder', sessionId, nodeId: 'n' } : { kind: 'owner' }, by: 'human', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-08T00:00:00Z', state,
}) as unknown as DecisionCard;
beforeEach(newPage);

test('a session\'s panel shows what that session asked and is still open, each answered there, with no arrow to where the owner is', async () => {
  let hub!: { onopen(): void; onmessage(e: { data: string }): void; onclose(e: { code: number }): void };
  put('WebSocket', class { static OPEN = 1; readyState = 1; constructor() { hub = this as unknown as typeof hub; } send() { /* a hub that listens */ } close() { /* gone */ } });
  const says = (m: object) => act(async () => hub.onmessage({ data: JSON.stringify(m) }));
  const p = await draw(createElement(AskedHere, { session: 'builder' }));
  await wait(10); // the page's clock starts at 0, which reads as never
  store.start();
  try {
    await act(async () => hub.onopen());
    await says({ t: 'fleet', nodes: [], accounts: [], sessions: [{ id: 'builder', name: 'builder', nodeId: 'n', role: 'worker', state: 'idle', cwd: '/w', createdAt: '2026-01-01T00:00:00Z' }], events: [], suggestions: [] });
    assert.equal(p.text('asked-here'), null, 'nothing is asked: nothing stands there');
    await says({ t: 'cards', cards: [card('c1', 'builder', 'Put the new page online?'), card('c2', 'other', 'Another session\'s'), card('c3', undefined, 'The owner\'s own'), card('c4', 'builder', 'An old one', 'answered')] });
    const text = p.text('asked-here') ?? '';
    for (const said of ['builder', 'Put the new page online?', 'Its tests pass.', 'a minute', 'Undo: One click puts the old page back.']) assert.ok(text.includes(said), said);
    assert.doesNotMatch(text, /Another session|own|An old one/);
    assert.equal(p.props('decision-card')['data-key'], 'card-c1');
    assert.equal(p.text('need-open'), null, 'its panel is already open');
    await wait(1000);
    await p.tap('card-option-later');
    assert.deepEqual(calls.filter((c) => c.path.startsWith('/api/cards/')).map((c) => [c.path, c.body]), [['/api/cards/c1/answer', { option: 'later' }]]);
    await act(async () => hub.onclose({ code: 1006 }));
    await wait(3000);
    assert.equal(p.props('card-option-now').disabled, true, 'with the hub away an answer would not arrive');
  } finally { store.stop(); await p.close(); }
});
