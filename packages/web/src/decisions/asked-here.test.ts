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

/** The page's link to a hub that listens, opened. */
async function linked(): Promise<{ says(m: object): Promise<void>; lost(): Promise<void> }> {
  let hub!: { onopen(): void; onmessage(e: { data: string }): void; onclose(e: { code: number }): void };
  put('WebSocket', class { static OPEN = 1; readyState = 1; constructor() { hub = this as unknown as typeof hub; } send() { /* a hub that listens */ } close() { /* gone */ } });
  store.start();
  await act(async () => hub.onopen());
  return { says: (m) => act(async () => hub.onmessage({ data: JSON.stringify(m) })), lost: () => act(async () => hub.onclose({ code: 1006 })) };
}

test('a session\'s panel shows what that session asked and is still open, each answered there, with no arrow to where the owner is', async () => {
  const p = await draw(createElement(AskedHere, { session: 'builder' }));
  await wait(10); // the page's clock starts at 0, which reads as never
  const { says, lost } = await linked();
  try {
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
    await lost();
    await wait(3000);
    assert.equal(p.props('card-option-now').disabled, true, 'with the hub away an answer would not arrive');
  } finally { store.stop(); await p.close(); }
});

test('ADR-038: a card about a worker that goes by another name now takes no tap for 450 ms, though its question reads as before: what the yes is to does not', async () => {
  const { says } = await linked(), oven = { id: 'oven', name: 'oven', nodeId: 'n', role: 'worker', state: 'idle', cwd: '/w', createdAt: '2026-01-01T00:00:00Z' };
  const p = await draw(createElement(AskedHere, { session: 'builder' })), yes = () => p.text('decision-yes') ?? '', rest = () => p.text('decision-card')?.replace(yes(), '');
  try {
    await says({ t: 'fleet', nodes: [], accounts: [], sessions: [oven], events: [], suggestions: [] });
    await says({ t: 'cards', cards: [{ ...card('c1', 'builder', 'Is its work done?'), worker: { session: 'oven', option: 'now', step: 'end' } }] });
    await wait(500);
    const before = rest();
    assert.equal(yes(), '«Put it online» is your yes to ending oven.');
    await says({ t: 'session', session: { ...oven, name: 'bakery' } });
    assert.equal(yes(), '«Put it online» is your yes to ending bakery.');
    assert.equal(rest(), before, 'nothing else on the card changed');
    const answers = () => calls.filter((c) => c.path.startsWith('/api/cards/')).map((c) => [c.path, c.body]);
    for (let ms = 0; ms < 450; ms += 50) {
      for (const option of ['now', 'later']) await p.tap(`card-option-${option}`);
      assert.deepEqual(answers(), [], `${ms} ms after`);
      await wait(50);
    }
    await wait(10);
    await p.tap('card-option-now');
    assert.deepEqual(answers(), [['/api/cards/c1/answer', { option: 'now' }]]);
  } finally { store.stop(); await p.close(); }
});

test('H-21 AC-4: her page shows what she asks with its answers, a question at a time, the nearest end first; what is there keeps its place until it is answered, here or elsewhere, also while she sleeps', async () => {
  const her = { id: 'her', name: 'Lysica', nodeId: 'n', role: 'supervisor', state: 'idle', cwd: '/w', createdAt: '2026-01-01T00:00:00Z' };
  const hers = (id: string, what: string, day: number, state = 'open') => ({ ...card(id, 'her', what, state), asker: { kind: 'session', name: 'Lysica', sessionId: 'her', nodeId: 'n' }, by: 'supervisor', until: `2026-01-0${day}T00:00:00Z` });
  const { says } = await linked(), fleet = (...sessions: object[]) => says({ t: 'fleet', nodes: [], accounts: [], sessions, events: [], suggestions: [] });
  try {
    await fleet(her);
    await says({ t: 'cards', cards: [hers('c1', 'The oven?', 5), hers('c2', 'The till?', 4), card('w', 'other', 'A worker\'s?')] });
    const p = await draw(createElement(AskedHere, { session: 'her', one: true }));
    const shown = () => /The oven|The till|The sign|A worker/g.exec(p.text('asked-here') ?? '')?.[0], count = () => (p.text('asked-here') ?? '').match(/Undo:/g)?.length;
    assert.deepEqual([shown(), count()], ['The till', 1]);
    await says({ t: 'card', card: hers('c3', 'The sign?', 3) });
    assert.deepEqual([shown(), count()], ['The till', 1], 'it is being read');
    await wait(1000);
    await p.tap('card-option-later');
    assert.deepEqual(calls.filter((c) => c.path.startsWith('/api/cards/')).map((c) => [c.path, c.body]), [['/api/cards/c2/answer', { option: 'later' }]]);
    await says({ t: 'card', card: hers('c2', 'The till?', 4, 'answered') });
    await wait(800);
    assert.deepEqual([shown(), count()], ['The till', 1], 'a second tap finds it there, off');
    await wait(200);
    assert.deepEqual([shown(), count()], ['The sign', 1]);
    // Answered in the tray, or on another device (AC-7).
    await says({ t: 'card', card: hers('c3', 'The sign?', 3, 'answered') });
    await wait(1000);
    assert.deepEqual([shown(), count()], ['The oven', 1]);
    // She sleeps: no session of hers is there, and her question waits on.
    await fleet();
    await p.show(createElement(AskedHere, { session: null, one: true }));
    assert.deepEqual([shown(), count()], ['The oven', 1]);
    await wait(1000);
    await p.tap('card-option-now');
    assert.equal(calls.at(-1)?.path, '/api/cards/c1/answer');
    await p.close();
  } finally { store.stop(); }
});

test('H-10 AC-1: the rule that an answer given here offers stands where its card stood, in the tray\'s words, behind every question; one from before the panel was opened, or of another\'s card, is in the tray alone', async () => {
  const words = 'Without asking you, end any worker, one you started too, once it has done nothing for 24 hours. What it left running ends with it. At most 5 in 24 hours, for 30 days.';
  const offer = (id: string) => ({ id, words, until: '2026-01-02T00:00:00Z' });
  const { says } = await linked();
  try {
    await says({ t: 'fleet', nodes: [], accounts: [], sessions: [{ id: 'her', name: 'Lysica', nodeId: 'n', role: 'supervisor', state: 'idle', cwd: '/w', createdAt: '2026-01-01T00:00:00Z' }], events: [], suggestions: [] });
    await says({ t: 'rules', rules: [], offers: [offer('c0')] });
    await says({ t: 'cards', cards: [card('c0', 'her', 'Answered before', 'answered'), card('c1', 'her', 'End the oven?'), card('c9', 'other', 'Another\'s')] });
    const p = await draw(createElement(AskedHere, { session: 'her' }));
    await wait(1000);
    assert.equal(p.text('decision-rule'), null, 'it is offered in the tray, for a day');
    await p.tap('card-option-now');
    await says({ t: 'card', card: card('c1', 'her', 'End the oven?', 'answered') });
    await says({ t: 'rules', rules: [], offers: [offer('c1'), offer('c9')] });
    await wait(1000);
    assert.match(p.text('asked-here') ?? '', /^\s*A rule for Lysica\?.*Without asking you, end any worker/);
    assert.ok(p.text('decision-rule')?.includes(words));
    await says({ t: 'card', card: card('c2', 'her', 'And the till?') });
    assert.match(p.text('asked-here') ?? '', /And the till\?.*A rule for Lysica\?/s, 'what waits for them comes first');
    await wait(500);
    await p.tap('rule-grant');
    assert.deepEqual(calls.filter((c) => c.path.endsWith('/rule')).map(({ path, body: { mark, ...rest } }) => [path, rest, typeof mark]), [['/api/cards/c1/rule', { grant: true, words }, 'string']]);
    await says({ t: 'rules', rules: [], offers: [] });
    await wait(1000);
    assert.equal(p.text('decision-rule'), null);
    await says({ t: 'card', card: card('c3', 'her', 'And the sign?') });
    await p.close();
    await says({ t: 'card', card: card('c3', 'her', 'And the sign?', 'answered') });
    await says({ t: 'rules', rules: [], offers: [offer('c3')] });
    const again = await draw(createElement(AskedHere, { session: 'her' }));
    assert.equal(again.text('decision-rule'), null, 'the panel was closed: it is in the tray');
    await again.close();
  } finally { store.stop(); }
});
