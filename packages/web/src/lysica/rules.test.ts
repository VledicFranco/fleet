// What she does without asking, on her page (H-10): each rule in the owner's words, how far it went, and taking it back.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { StandingRule } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { calls, draw, hub, microphone, newPage, put, wait } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';
import { ruleState } from './Rules.tsx';

let socket: { onopen(): void; onmessage(e: { data: string }): void };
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

test('H-10 AC-2 AC-5: a rule that has no limit, would read otherwise now, or is for workers she may not end is said to do nothing', () => {
  assert.match(ruleState({ ...rule, limit: null, problem: 'no-limit' }), /has no limit, so it does nothing: you are asked/);
  assert.match(ruleState({ ...rule, problem: 'changed' }), /does nothing: you are asked/);
  assert.match(ruleState({ ...rule, problem: 'not-allowed' }), /may end no worker there now, so it does nothing: you are asked\. It works again with «drives every worker» on\.$/);
});
