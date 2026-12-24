// What she does without asking, on her page (H-10): each rule in the owner's words, how far it went, and taking it back.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { StandingRule } from '@fleet/protocol';
import { ui, wsManager } from '../data/index.ts';
import { calls, draw, hub, microphone, newPage, put, sentTwice, wait } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';
import { actOf } from './chat.ts';
import { ruleState } from './Rules.tsx';

let socket: { onopen(): void; onmessage(e: { data: string }): void; onclose(e: { code: number }): void };
put('WebSocket', class { static OPEN = 1; readyState = 1; constructor() { socket = this as unknown as typeof socket; } send() { /* a hub that listens */ } close() { /* gone */ } });
microphone();
const says = (m: object) => act(async () => { socket.onmessage({ data: JSON.stringify(m) }); });
const rule: StandingRule = {
  id: 'c1', kind: 'session.stop', domain: 'default', words: 'Without asking you, end any worker, once it has done nothing for 24 hours. At most 5 in 24 hours, for 30 days.',
  limit: { idleHours: 24, perDay: 5, days: 30 }, grantedAt: '1970-01-01T00:00:00Z', endsAt: '1970-01-31T00:00:00Z', used: 2,
};
beforeEach(() => { wsManager.stop(); newPage(); });

test('H-10 AC-3: her page says each standing rule in the owner\'s words, how much of its limit is used and its end, also while she sleeps, and one tap takes it back', async () => {
  hub.set('/api/lysica', () => ({ session: null, gemini: false, retired: [], keeper: { state: 'asleep' } }));
  hub.set('/api/rules/c1/take-back', () => ({ rule: 'c1', takenBack: true, underWay: 1 }));
  wsManager.start();
  await act(async () => { socket.onopen(); });
  await says({ t: 'fleet', nodes: [], accounts: [], sessions: [], events: [], suggestions: [], hub: null });
  const p = await draw(createElement(LysicaView));
  assert.equal(p.text('lys-rules'), null, 'no rule, no list');
  await says({ t: 'rules', rules: [rule], offers: [] });
  assert.ok(p.text('lys-rule')?.includes(rule.words));
  assert.equal(p.text('lys-rule-state'), '2 of 5 done in the last 24 hours · ends in 30d');
  await p.tap('rule-take-back');
  assert.deepEqual(calls.filter((c) => c.path.includes('/rules/')).map((c) => c.path), ['/api/rules/c1/take-back']);
  await says({ t: 'rules', rules: [], offers: [] });
  await wait(20);
  assert.equal(p.text('lys-rules'), null, 'the hub says it is gone');
  await p.close();
});

test('H-10: what she does with the owner\'s rules reads in words in her conversation, and never as the name of a tool', () => {
  assert.deepEqual(['fleet_rules', 'fleet_rule_take_back'].map((t) => actOf(`mcp__fleet__${t}`).label), ['Looked at your rules', 'Took back a rule of yours']);
});

test('H-10 AC-3: a rule taken back as the line was cut: sent twice by the browser it is said to be taken back; with no reply at all, only one that still stands is said to be not', async () => {
  const fleet = { t: 'fleet', nodes: [], accounts: [], sessions: [], events: [], suggestions: [], hub: null }, all = { t: 'rules', rules: [rule], offers: [] };
  const said = () => ui.get().toasts.map((x) => [x.title, x.body]);
  hub.set('/api/lysica', () => ({ session: null, gemini: false, retired: [], keeper: { state: 'asleep' } }));
  wsManager.start();
  await act(async () => { socket.onopen(); });
  await says(fleet);
  await says(all);
  const p = await draw(createElement(LysicaView));
  sentTwice('/api/rules/c1/take-back');
  await p.tap('rule-take-back');
  assert.deepEqual(said().map(([title]) => title), ['Taken back: you are asked again']);
  hub.set('/api/rules/c1/take-back', () => { throw new TypeError('Failed to fetch'); });
  for (const counted of [true, false]) {
    for (const x of ui.get().toasts) ui.dismiss(x.id);
    await says(all);
    await p.tap('rule-take-back');
    await act(async () => { socket.onclose({ code: 1006 }); });
    await wait(1100);
    assert.deepEqual([said(), p.props('rule-take-back').disabled], [[], true], 'not known yet');
    await act(async () => { socket.onopen(); });
    await says(fleet);
    await says(counted ? { ...all, rules: [] } : all);
    await wait(8000);
    assert.deepEqual(said(), counted ? [] : [['The rule was not taken back', 'No answer came back, and it still stands: take it back again.']]);
  }
  assert.notEqual(p.props('rule-take-back').disabled, true);
  await p.close();
});

test('H-10 AC-2 AC-5: a rule that has no limit, would read otherwise now, or is for workers she may not end is said to do nothing', () => {
  assert.match(ruleState({ ...rule, limit: null, problem: 'no-limit' }), /has no limit, so it does nothing: you are asked/);
  assert.match(ruleState({ ...rule, problem: 'changed' }), /does nothing: you are asked/);
  assert.match(ruleState({ ...rule, problem: 'not-allowed' }), /may end no worker there now, so it does nothing: you are asked\. It works again with «drives every worker» on\.$/);
});
