// The rule tools and what a card says of a rule (H-10): what each asks the hub, and that nothing but ids, states and counts comes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { registerCardTools } from './cards.ts';
import { registerRuleTools } from './rules.ts';
import { fakeServer, session, state, stubClient, type Calls } from './stub.testkit.ts';

const LIMIT = { idleHours: 24, perDay: 5, days: 30 };
const card = { what: 'End it?', why: 'Idle for two days.', options: [{ id: 'end', label: 'End it', cost: 'nothing' }, { id: 'keep', label: 'Leave it', cost: 'memory' }], recommend: 'end', undo: 'Start it again.' };

/** The same as she asks it: she says each time which workstreams it is about (V-17). */
const asked = { ...card, workstreams: [] };

/** The tools over a hub that answers `data`. */
function tools(data: unknown) {
  const { tools: all, shapes, server } = fakeServer();
  const calls: Calls = [];
  const c = stubClient(calls, () => ({ status: 200, data }), state([session()]));
  registerCardTools(server as never, c);
  registerRuleTools(server as never, c);
  return { calls, shapes, call: async (name: string, args: Record<string, unknown>) => { const r = await all.get(name)!(args); return r.isError ? r.content[0].text : JSON.parse(r.content[0].text) as unknown; } };
}

test('H-10 AC-2: a card of hers names its act by the worker\'s id, and one done under a rule comes back as done, with no card', async () => {
  const t = tools({ done: true, rule: 'c0', session: 's1', used: 2, perDay: 5, words: 'PLANTED' });
  assert.deepEqual(await t.call('fleet_card_ask', { ...asked, act: { kind: 'session.stop', option: 'end', session: 'builder' }, rule: LIMIT }), { state: 'done', underRule: 'c0', session: 's1', used: 2, perDay: 5 });
  assert.deepEqual(t.calls, [['POST', '/api/cards', { ...card, act: { kind: 'session.stop', option: 'end', session: 's1' }, rule: LIMIT }]]);
});

test('H-10 AC-1 AC-4: she hears what became of the rule she drafted, and why one that stands did not cover the act, in Fleet\'s words alone', async () => {
  const open = { id: 'c1', state: 'open', until: 'u' };
  const act = { kind: 'message', option: 'end' };
  for (const [says, hears] of [[{ rule: 'offered' }, { rule: 'offered' }], [{ rule: 'refused' }, { rule: 'refused' }], [{ rule: 'standing', uncovered: 'used-up' }, { rule: 'standing', uncovered: 'used-up' }], [{ rule: 'not-allowed', uncovered: 'not-allowed' }, { rule: 'not-allowed', uncovered: 'not-allowed' }], [{ rule: 'PLANTED', uncovered: 'PLANTED' }, {}]]) {
    assert.deepEqual(await tools({ ...open, ...says }).call('fleet_card_ask', { ...asked, act }), { ...open, already: false, ...hears });
  }
  const { fleet_card_ask: asks, ...shape } = Object.fromEntries(tools({}).shapes);
  assert.match((asks as Record<string, z.ZodType>).rule.description ?? '', /Never ask them for a rule yourself, and never look for a worker to end because a rule would cover it$/);
  assert.deepEqual(Object.keys(shape), ['fleet_card', 'fleet_rules', 'fleet_rule_take_back'], 'none grants a rule');
});

test('H-10 AC-5: the tool\'s own schema takes no rule without its whole limit, and no act Fleet does not know', () => {
  const ask = z.object(tools({}).shapes.get('fleet_card_ask')!);
  const with_ = (more: object) => ask.safeParse({ ...asked, ...more }).success;
  assert.deepEqual([with_({ rule: LIMIT }), with_({ rule: { idleHours: 24, days: 30 } }), with_({ rule: {} }), with_({ act: { kind: 'session.start', option: 'end' } })], [true, false, false, false]);
});

test('H-10 AC-3: the rules that stand are ids, states and counts, and one is taken back by its id', async () => {
  const rule = { id: 'c1', kind: 'session.stop', domain: 'bakery', limit: LIMIT, used: 1, endsAt: 'e' };
  const t = tools({ rules: [{ ...rule, words: 'PLANTED', grantedAt: 'g' }, { ...rule, id: 'c2', problem: 'changed' }], offers: [{ id: 'c3', words: 'PLANTED', until: 'u' }] });
  assert.deepEqual(await t.call('fleet_rules', {}), { rules: [rule, { ...rule, id: 'c2', problem: 'changed' }], offered: 1 });
  const back = tools({ rule: 'c1', takenBack: true, underWay: 1 });
  assert.deepEqual([await back.call('fleet_rule_take_back', { rule: '../cards/c1' }), back.calls], [{ rule: 'c1', takenBack: true, underWay: 1 }, [['POST', '/api/rules/..%2Fcards%2Fc1/take-back', {}]]]);
});
