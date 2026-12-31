// What she does without asking, on her page (H-10): each rule in the owner's words, how far it went, and taking it back.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { FleetEvent, SessionInfo, StandingRule } from '@fleet/protocol';
import { ui, wsManager } from '../data/index.ts';
import { calls, draw, hub, microphone, newPage, put, sentTwice, wait } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';
import { actOf } from './acts.ts';
import { threadFrom } from './chat.ts';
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

test('H-10 AC-2: her conversation says what came of what she asked as the hub logged it: the worker that ended under a rule of the owner\'s, by its name, or the card that was made; until then that she went to ask, and where neither came of it that she could not', async () => {
  const ev = (id: number, kind: string, data: object, actor: string | null = null) => ({ id, at: '', nodeId: 'n1', sessionId: 'l', accountId: null, kind, actor, data }) as FleetEvent;
  // As her computer writes it down: the names of what the question was given, never its words (ADR-010 §4). Only one that names an act can come under a rule.
  const tool = 'mcp__fleet__fleet_card_ask', given = (more = 'act') => `{what, why, options, recommend, undo${more && `, ${more}`}}`, input = given(), asks = (id: number, more?: string) => ev(id, 'hook.PreToolUse', { tool, input: given(more) });
  const card = (id: number, by = 'supervisor') => ev(id, 'audit.card.create', { card: 'c2', what: 'End the worker oven?', asker: 'Lysica' }, by);
  const used = (id: number, more = {}) => ev(id, 'rule.used', { rule: 'c1', worker: 's2', name: 'till', ...more }, 'supervisor');
  const says = (...events: FleetEvent[]) => threadFrom(events).map((i) => (i.kind === 'act' ? [i.label, i.detail] : [i.kind]));
  const went = ['Went to ask you', input], ended = ['Ended till under a rule of yours', ''], made = ['Asked you on a card', 'End the worker oven?'];
  assert.deepEqual(says(asks(1)), [went], 'while it runs it is true of both');
  assert.deepEqual(says(asks(1), used(2), ev(3, 'hook.PostToolUse', { tool })), [ended], 'no card was made, and none is spoken of');
  assert.deepEqual(says(asks(1), card(2), ev(3, 'hook.PostToolUse', { tool })), [made]);
  const wentWith = (more: string) => ['Went to ask you', given(more)], notAsked = (more?: string) => ['Could not ask you on a card', given(more)], done = (id: number) => ev(id, 'hook.PostToolUse', { tool }), refused = (id: number) => ev(id, 'hook.PostToolUseFailure', { tool });
  assert.deepEqual(says(asks(1, 'money'), ev(2, 'hook.PostToolUseFailure', { tool }), asks(3), asks(4, 'until'), card(5), used(6)), [notAsked('money'), made, ended], 'refused, it made nothing, and that line is left and says so; two at once are two');
  assert.deepEqual(says(asks(1), asks(2, 'until'), used(3)), [wentWith('until'), ended], 'an act came of the question that named one, not of the last');
  assert.deepEqual([says(asks(1, 'until'), used(2), asks(3), done(4)), says(used(1), asks(2, 'until'))], [[wentWith('until'), ended], [ended, wentWith('until')]], 'nor of one that named none');
  assert.deepEqual(says(used(2), asks(1), used(2)), [ended], 'from her history and live');
  assert.deepEqual(says(asks(1), used(2, { failed: true })), [['Could not end till under a rule of yours', '']]);
  assert.deepEqual(says(asks(1), used(2, { failed: true, unsure: true })), [['May not have ended till, under a rule of yours', '']]);
  assert.deepEqual(says(card(1, 'human'), card(2, 'system')), [], 'cards that others made for her');
  // Her computer holds back what it saw while its link is down: the hub's record is there before the hook that she asked.
  assert.deepEqual([says(used(1), asks(2), done(3)), says(card(1), asks(2, 'until'), done(3))], [[ended], [made]], 'one line, whichever comes first');
  assert.deepEqual(says(card(1), used(2), asks(3), done(4), asks(5), done(6), asks(7)), [made, ended, went], 'each record has one question, and the next one waits for its own');
  // With it comes all else that waited there, what she did and was told before she asked.
  const ran = (id: number) => ev(id, 'hook.PreToolUse', { tool: 'Bash', input: 'ls' }), ls = ['Ran a command', 'ls'], told = (id: number) => ev(id, 'hook.UserPromptSubmit', { prompt: 'and the oven?' });
  assert.deepEqual(says(card(1), ran(2), ev(3, 'hook.PostToolUse', { tool: 'Bash' }), asks(4), done(5)), [made, ls], 'also after something else she did');
  assert.deepEqual(says(used(1), told(2), ran(3), asks(4), done(5)), [ended, ['you'], ls], 'or was told');
  assert.deepEqual(says(card(1), ran(2), asks(3), done(4), ran(5), asks(6), refused(7)), [made, ls, ls, notAsked()], 'and only once');
  // One that ended takes no later record: where she was refused, or asks that already, its line stands for good, and the record is another question's.
  const stop = (id: number, kind = 'hook.Stop') => ev(id, kind, {}), begins = (id: number) => ({ ...ev(id, 'audit.rule.act', { rule: 'c1' }, 'supervisor'), sessionId: 's2' });
  assert.deepEqual(says(asks(1, 'money'), refused(2), card(3), asks(4), done(5)), [notAsked('money'), made], 'refused');
  assert.deepEqual(says(asks(1, 'money'), done(2), card(3), ran(4), asks(5), done(6)), [['Asked you on a card', given('money')], made, ls], 'or asked already');
  assert.deepEqual(says(asks(1), asks(2, 'until'), refused(3), card(4), asks(5)), [notAsked(), made, went], 'of two at once one is still open: the record is of that');
  // One that was cut has no end of its own: her turn's is.
  assert.deepEqual(says(asks(1, 'money'), told(2), stop(3), card(4), asks(5), done(6)), [wentWith('money'), ['you'], made], 'cut');
  assert.deepEqual(says(asks(1, 'money'), stop(2, 'hook.StopFailure'), card(3), asks(4)), [wentWith('money'), ['error'], made], 'or by an error');
  assert.deepEqual(says(told(1), asks(2, 'money'), told(3), card(4), asks(5), done(6), stop(7)), [['you'], wentWith('money'), ['you'], made], 'or by Esc, of which no hook tells: her next prompt does');
  assert.deepEqual(says(asks(1, 'money'), stop(2), asks(3), refused(4), card(5), asks(6)), [wentWith('money'), notAsked(), made], 'and the next one ends by its own');
  assert.deepEqual(says(card(1), stop(2), asks(3), done(4)), [made], 'the end of a turn held back before her question ends no wait for it');
  // So with an act that began once it had ended: the hub's word of that act is another question's, which her computer still holds back.
  assert.deepEqual(says(asks(1, 'act, until'), refused(2), begins(3), used(4), asks(5), done(6)), [notAsked('act, until'), ended], 'refused, and the next one did it');
  assert.deepEqual(says(asks(1, 'act, until'), stop(2), begins(3), used(4), asks(5), done(6)), [wentWith('act, until'), ended], 'cut');
  assert.deepEqual(says(asks(1, 'act, until'), told(2), told(3), stop(4), begins(5), used(6, { failed: true }), told(7), asks(8), refused(9)), [wentWith('act, until'), ['you'], ['you'], ['Could not end till under a rule of yours', ''], ['you']], 'turns later, and what did not go through');
  assert.deepEqual(says(asks(1, 'act, until'), begins(2), refused(3), used(4), asks(5)), [ended, went], 'one that ended while its act was under way has it still');
  assert.deepEqual(says(asks(1, 'act, until'), refused(2), stop(3), told(4), asks(5, 'money'), card(6), begins(7), used(8), done(9), asks(10), done(11)), [notAsked('act, until'), ['you'], made, ended], 'nor has one that was over before another was asked, whose end is held back');
  assert.deepEqual(says(asks(1, 'act, until'), told(2), asks(3), card(4), begins(5), used(6), done(7), asks(8), done(9)), [wentWith('act, until'), ['you'], made, ended], 'cut, the same');
  assert.deepEqual(says(asks(1), asks(2, 'money'), refused(3), begins(4), used(5, { failed: true }), refused(6)), [notAsked('money'), ['Could not end till under a rule of yours', '']], 'of two at once nobody can tell which it was that ended, until the act begins that only one of them named');
  // What the page has can begin just after her question: that one ends without having begun, and its record takes no other's line.
  assert.deepEqual(says(card(1), done(2), asks(3), refused(4)), [made, notAsked()], 'the next one is another question');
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
  assert.match(p.text('lys-trail')!, /Ended till under a rule of yours$/);
  await p.close();
});

const ASK = 'mcp__fleet__fleet_card_ask', NAMES = '{what, why, options, recommend, undo, act, rule}';
const event = (id: number, kind: string, data: Record<string, unknown> = {}, sessionId = 'l1', actor = 'system') => ({ id, at: new Date(id * 1000).toISOString(), kind, sessionId, nodeId: null, accountId: null, actor, data }) as unknown as FleetEvent;
const asks = (id: number, input = NAMES) => event(id, 'hook.PreToolUse', { tool: ASK, input }), did = (id: number) => event(id, 'hook.PostToolUse', { tool: ASK }), failed = (id: number) => event(id, 'hook.PostToolUseFailure', { tool: ASK });
const card = (id: number, by = 'supervisor') => event(id, 'audit.card.create', { card: `c${id}` }, 'l1', by), ruled = (id: number, worker = 'w1') => event(id, 'audit.rule.act', { rule: 'c1', used: 1, perDay: 5 }, worker, 'supervisor');
const lost = (id: number, data: object = {}) => event(id, 'rule.failed', { rule: 'c1', error: 'x', ...data }, 'w1'), used = (id: number, data: object = {}, worker = 'w1', name = 'till') => event(id, 'rule.used', { rule: 'c1', worker, name, ...data }, 'l1', 'supervisor');

test('H-10 AC-2: her conversation says what became of an act she asked leave for: you were asked on a card, or the worker was ended under a rule of yours; where the page cannot tell, both are said, and never the one for the other; and what the hub says on that worker and on her own session is one line', () => {
  const EITHER = 'Asked you, or did it under a rule of yours', WENT = 'order: Went to ask you', ENDED = 'stop: Ended till under a rule of yours', name = (id?: string | null) => (id === 'w1' ? 'till' : undefined);
  const says = (...events: FleetEvent[]) => threadFrom(events, name).map((i) => (i.kind === 'act' ? `${i.icon}: ${i.label}` : i.kind));
  assert.deepEqual(says(asks(1), ruled(2), did(3)), ['stop: Ended till under a rule of yours']);
  assert.deepEqual([says(asks(1), ruled(2)), says(asks(1), ruled(2), used(3)), says(asks(1), used(3))], [[WENT], [ENDED], [ENDED]], 'the hub says that it begins, then what came of it: before the tool has ended too, and by either alone');
  assert.deepEqual(says(asks(1), ruled(2), used(3), did(4), asks(5), ruled(6), used(7), did(8)), [ENDED, ENDED], 'started again meanwhile, and ended again');
  assert.deepEqual(says(asks(1), asks(2), ruled(3), ruled(4, 'w9'), used(5, {}, 'w9', 'oven'), used(6)), [ENDED, 'stop: Ended oven under a rule of yours'], 'of two at once each has its own worker');
  assert.deepEqual(says(asks(1), ruled(2, 'w9'), did(3)), ['stop: Ended a worker under a rule of yours'], 'one the page does not have');
  assert.deepEqual(says(asks(1), card(2), did(3)), ['order: Asked you on a card']);
  assert.deepEqual([says(asks(1)), says(asks(1), did(2))], [[WENT], [`order: ${EITHER}`]], 'under way, or with nothing more on the page: a question she had asked already, say');
  assert.deepEqual(says(asks(1, '{what, why, options, recommend, undo}'), did(2)), ['order: Asked you on a card'], 'one that names no act is only ever asked');
  // What did not go through is not said to be done.
  assert.deepEqual(says(asks(1), ruled(2), lost(3), failed(4)), ['stop: Could not end till under a rule of yours']);
  assert.deepEqual(says(asks(1), ruled(2), lost(3, { unsure: true }), failed(4)), ['stop: May not have ended till, under a rule of yours']);
  assert.deepEqual([says(asks(1), failed(2)), says(asks(1, '{what}'), failed(2))], [['order: Could not ask you on a card'], ['order: Could not ask you on a card']], 'refused: no card, and nothing done');
  // Her tool can fail, or her turn be over, before the hub says what became of the stop; or it never does, for it went away meanwhile.
  const turnOver = (id: number) => event(id, 'hook.UserPromptSubmit', { prompt: 'x' }), COULD_NOT = 'stop: Could not end till under a rule of yours', MAY_NOT = 'stop: May not have ended till, under a rule of yours';
  assert.deepEqual([says(asks(1), ruled(2), failed(3)), says(asks(1), ruled(2), turnOver(3))], [[MAY_NOT], [MAY_NOT, 'you']], 'nobody knows: neither done nor not');
  assert.deepEqual([says(asks(1), ruled(2), failed(3), used(4)), says(asks(1), ruled(2), turnOver(3), used(4)), says(asks(1), failed(2), used(3))], [[ENDED], [ENDED, 'you'], [ENDED]], 'she was stopped, and the act went on without her: the hub says that it went through');
  assert.deepEqual(says(asks(1), ruled(2), failed(3), event(4, 'session.exited', {}, 'w1'), used(5)), [ENDED], 'as its end comes: the worker\'s own, then what the hub says of the act');
  assert.deepEqual([says(asks(1), ruled(2), failed(3), lost(4)), says(asks(1), ruled(2), failed(3), lost(4, { unsure: true }))], [[COULD_NOT], [MAY_NOT]], 'said after her tool failed');
  assert.deepEqual([says(asks(1), ruled(2), turnOver(3), lost(4)), says(asks(1), ruled(2), turnOver(3), lost(4, { unsure: true }))], [[COULD_NOT, 'you'], [MAY_NOT, 'you']], 'said after her turn');
  assert.deepEqual(says(asks(1), ruled(2), did(3), asks(4), ruled(5), turnOver(6), lost(7)), ['stop: Ended till under a rule of yours', COULD_NOT, 'you'], 'it was started again meanwhile: of the two, the last did not go through');
  assert.deepEqual(says(asks(1), ruled(2), did(3), ruled(4), lost(5)), ['stop: Ended till under a rule of yours'], 'nor is it that of one that this conversation does not have');
  assert.deepEqual(says(asks(1), asks(2), card(3), ruled(4), failed(5), did(6)), ['order: Asked you on a card', MAY_NOT], 'of two at once, the card is there whichever failed');
  // Two at once, one done and one asked; and what somebody else did, before, after or beside hers, is no act of this conversation.
  assert.deepEqual(says(asks(1), asks(2), ruled(3), card(4), did(5), did(6)), ['stop: Ended till under a rule of yours', 'order: Asked you on a card']);
  assert.deepEqual(says(ruled(1), asks(2), card(3, 'human'), did(4), ruled(5), card(6)), [`order: ${EITHER}`, 'order: Asked you on a card'], 'a card of hers is always told, one that the owner made never');
  // One she was stopped in, whose end nothing tells: what a rule let her do a turn later is not that one's.
  assert.deepEqual(says(asks(1), event(2, 'hook.UserPromptSubmit', { prompt: 'x' }), asks(3), ruled(4), did(5)), [WENT, 'you', ENDED]);
});

test('H-10 AC-2: on her page the worker that a rule let her end stands by its name in her conversation, by what the hub logged on that worker', async () => {
  const s = { id: 'l1', nodeId: 'n1', accountId: 'a1', name: 'Lysica', role: 'supervisor', state: 'idle', createdAt: '1970-01-01T00:00:00Z' }, till = { ...s, id: 'w1', name: 'till', role: 'worker' };
  hub.set('/api/lysica', () => ({ session: s, gemini: false, retired: [], keeper: { state: 'awake' } }));
  hub.set('/api/sessions/l1/events', () => ({ events: [asks(1), did(3)] }));
  wsManager.start();
  await act(async () => { socket.onopen(); });
  await says({ t: 'fleet', nodes: [{ id: 'n1', name: 'mini', online: true, roots: [] }], accounts: [], sessions: [s, till], events: [], suggestions: [], hub: null });
  const p = await draw(createElement(LysicaView));
  await wait(20);
  assert.match(p.text('lys-trail') ?? '', /Asked you, or did it under a rule of yours/, 'her history alone does not tell');
  await says({ t: 'event', event: asks(11) });
  await says({ t: 'event', event: ruled(12) });
  assert.match(p.text('lys-trail') ?? '', /Went to ask you\{/, 'it begins, and nobody knows yet what comes of it');
  await says({ t: 'event', event: did(13) });
  assert.match(p.text('lys-trail') ?? '', /Ended till under a rule of yours$/);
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
