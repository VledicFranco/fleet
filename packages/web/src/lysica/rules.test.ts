// What she does without asking, on her page (H-10): each rule in the owner's words, how far it went, and taking it back.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { FleetEvent, SessionInfo, StandingRule } from '@fleet/protocol';
import { ui, wsManager } from '../data/index.ts';
import { calls, draw, hub, microphone, newPage, put, sentTwice, wait } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';
import { actOf, threadFrom } from './chat.ts';
import { ruleState } from './Rules.tsx';
import { rows, Thread } from './Thread.tsx';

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

test('H-10 AC-2: her conversation says what came of what she asked as the hub logged it: the worker that ended under a rule of the owner\'s, by its name, or the card that was made; until then, and where neither was, that she went to ask', async () => {
  const ev = (id: number, kind: string, data: object, actor: string | null = null) => ({ id, at: '', nodeId: 'n1', sessionId: 'l', accountId: null, kind, actor, data }) as FleetEvent;
  // As her computer writes it down: the names of what the question was given, never its words (ADR-010 §4). Only one that names an act can come under a rule.
  const tool = 'mcp__fleet__fleet_card_ask', given = (more = 'act') => `{what, why, options, recommend, undo${more && `, ${more}`}}`, input = given(), asks = (id: number, more?: string) => ev(id, 'hook.PreToolUse', { tool, input: given(more) });
  const card = (id: number, by = 'supervisor') => ev(id, 'audit.card.create', { card: 'c2', what: 'End the worker oven?', asker: 'Lysica' }, by);
  const used = (id: number, more = {}) => ev(id, 'rule.used', { rule: 'c1', worker: 's2', name: 'till', ...more }, 'supervisor');
  const says = (...events: FleetEvent[]) => threadFrom(events).map((i) => (i.kind === 'act' ? [i.label, i.detail] : [i.kind]));
  const went = ['Went to ask you', input], ended = ['Ended a worker under a rule of yours', 'till'], made = ['Asked you on a card', 'End the worker oven?'];
  assert.deepEqual(says(asks(1)), [went], 'while it runs it is true of both');
  assert.deepEqual(says(asks(1), used(2), ev(3, 'hook.PostToolUse', { tool })), [ended], 'no card was made, and none is spoken of');
  assert.deepEqual(says(asks(1), card(2), ev(3, 'hook.PostToolUse', { tool })), [made]);
  const wentWith = (more: string) => ['Went to ask you', given(more)], done = (id: number) => ev(id, 'hook.PostToolUse', { tool }), refused = (id: number) => ev(id, 'hook.PostToolUseFailure', { tool });
  assert.deepEqual(says(asks(1, 'money'), ev(2, 'hook.PostToolUseFailure', { tool }), asks(3), asks(4, 'until'), card(5), used(6)), [wentWith('money'), made, ended], 'refused, it made nothing, and that line is left; two at once are two');
  assert.deepEqual(says(asks(1), asks(2, 'until'), used(3)), [wentWith('until'), ended], 'an act came of the question that named one, not of the last');
  assert.deepEqual([says(asks(1, 'until'), used(2), asks(3), done(4)), says(used(1), asks(2, 'until'))], [[wentWith('until'), ended], [ended, wentWith('until')]], 'nor of one that named none');
  assert.deepEqual(says(used(2), asks(1), used(2)), [ended], 'from her history and live');
  assert.deepEqual(says(asks(1), used(2, { failed: true })), [['Could not end a worker under a rule of yours', 'till']]);
  assert.deepEqual(says(asks(1), used(2, { failed: true, unsure: true })), [['May not have ended a worker under a rule of yours', 'till']]);
  assert.deepEqual(says(card(1, 'human'), card(2, 'system')), [], 'cards that others made for her');
  // Her computer holds back what it saw while its link is down: the hub's record is there before the hook that she asked.
  assert.deepEqual([says(used(1), asks(2), done(3)), says(card(1), asks(2, 'until'), done(3))], [[ended], [made]], 'one line, whichever comes first');
  assert.deepEqual(says(card(1), used(2), asks(3), done(4), asks(5), done(6), asks(7)), [made, ended, went], 'each record has one question, and the next one waits for its own');
  // With it comes all else that waited there, what she did and was told before she asked.
  const ran = (id: number) => ev(id, 'hook.PreToolUse', { tool: 'Bash', input: 'ls' }), ls = ['Ran a command', 'ls'], told = (id: number) => ev(id, 'hook.UserPromptSubmit', { prompt: 'and the oven?' });
  assert.deepEqual(says(card(1), ran(2), ev(3, 'hook.PostToolUse', { tool: 'Bash' }), asks(4), done(5)), [made, ls], 'also after something else she did');
  assert.deepEqual(says(used(1), told(2), ran(3), asks(4), done(5)), [ended, ['you'], ls], 'or was told');
  assert.deepEqual(says(card(1), ran(2), asks(3), done(4), ran(5), asks(6), refused(7)), [made, ls, ls, went], 'and only once');
  // What the page has can begin just after her question: that one ends without having begun, and its record takes no other's line.
  assert.deepEqual(says(card(1), done(2), asks(3), refused(4)), [made, went], 'the next one is another question');
  assert.deepEqual(says(card(1), done(2), ran(3), asks(4)), [made, ls, went], 'also after something else she did');
  assert.deepEqual(says(card(1), done(2), told(3), asks(4)), [made, ['you'], went], 'or was told');
  assert.deepEqual(says(used(1), refused(2), asks(3)), [ended, went], 'however it ended');
  assert.deepEqual(says(card(1), used(2), done(3), asks(4), done(5), asks(6)), [made, ended, went], 'of two, the other still waits for its own');
  assert.deepEqual(says(asks(1), card(2), used(3), done(4), asks(5)), [made, ended], 'one that began here ends nothing but itself');
  assert.deepEqual(rows(threadFrom([asks(1), ev(2, 'hook.PermissionRequest', { tool, input }), used(3)])).map((r) => r.kind), ['ask', 'trail']);
  const at = (...events: FleetEvent[]) => createElement(Thread, { items: threadFrom(events), pending: [], session: { id: 'l', state: 'busy' } as SessionInfo, history: 'loaded', manifest: null, onRetry: () => undefined, onResend: () => undefined });
  const p = await draw(at(asks(1)));
  assert.match(p.text('lys-typing')!, /Went to ask you…$/);
  await p.show(at(asks(1), used(2)));
  assert.match(p.text('lys-trail')!, /Ended a worker under a rule of yourstill$/);
  await p.close();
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
