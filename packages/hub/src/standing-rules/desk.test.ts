// The owner's standing rules (H-10) on a real hub and its file: what is offered and granted, what is done under a rule and what is
// asked all the same, taking back, and what is never a rule. Over HTTP, with the credentials: api/rules.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROTECTED_KINDS, type RuleWhy } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { DAY, desk, domain, HOUR, LIMIT, refused, WORDS } from './desk.testkit.ts';
import { readKept, readProposal, RULES } from './rules.ts';
import { ruleWords } from './words.ts';

test('H-10 AC-1: once the owner chose the act on its card they are offered the rule drafted from it, with its limit in words, and the pages hear it', () => {
  const w = desk();
  try {
    assert.deepEqual(w.ask('c1'), { rule: 'offered' });
    assert.deepEqual(w.rules.list(), { rules: [], offers: [] }, 'nothing before they answered');
    w.answer('c1');
    assert.deepEqual(w.rules.list(), { rules: [], offers: [{ id: 'c1', words: WORDS, until: new Date(w.clock.t + DAY).toISOString() }] });
    assert.deepEqual(w.told(), [{ rules: [], offers: ['c1'] }], 'told with the answer');
    w.clock.t += DAY;
    w.rules.tick();
    assert.deepEqual([w.rules.list().offers, w.told().at(-1)], [[], { rules: [], offers: [] }], 'for a day, and then the pages hear that too');
  } finally { w.done(); }
});

test('H-10 AC-1: no rule is offered on another answer, on one not the owner\'s, on a card without a draft or to a card that was asked already; of several for one domain the newest', () => {
  const w = desk();
  try {
    w.ask('c1');
    w.answer('c1', 'keep');
    assert.deepEqual(w.ask('c2', 's2', null), {}, 'she drafted none');
    w.answer('c2');
    w.ask('c3', 's2');
    w.cards.set('c3', { ...w.cards.get('c3')!, state: 'answered', answer: { option: 'end', by: 'supervisor', at: new Date(w.clock.t).toISOString() } });
    assert.deepEqual(w.rules.drafted({ ...w.cards.get('c1')!, already: true }, readProposal({ kind: 'session.stop', option: 'end', session: 's1' }, LIMIT)), { rule: 'not-taken' });
    assert.deepEqual(w.rules.list().offers, []);
    w.clock.t += 1;
    w.ask('c4', 's2');
    w.clock.t += 1;
    w.ask('c5', 's3', { ...LIMIT, perDay: 1 });
    w.answer('c5');
    w.answer('c4');
    assert.deepEqual(w.rules.list().offers.map((o) => o.id), ['c5']);
  } finally { w.done(); }
});

test('H-10 AC-1: a rule reads as its act, its domain and its limit, and says how far one goes that no domain bounds', () => {
  const [bakery, limit] = [[{ id: 'bakery', name: 'The bakery' }], { idleHours: 12, perDay: 1, days: 1 }];
  const reads = (whom: string) => `Without asking you, end ${whom}, one you started too, once it has done nothing for 12 hours. What it left running ends with it. At most 1 in 24 hours, for 1 day.`;
  assert.equal(ruleWords('session.stop', 'bakery', LIMIT, bakery), WORDS);
  assert.equal(ruleWords('session.stop', 'default', limit, bakery), reads('any worker that is in none of your domains'));
  assert.equal(ruleWords('session.stop', 'default', limit, []), reads('any worker'));
  assert.equal(ruleWords('session.stop', 'gone', limit, bakery), null);
});

test('H-10 AC-1: the owner grants by the very words, once: other words, another credential, a second rule for the domain and a late yes are refused; «Not now» holds a month', async () => {
  const w = desk();
  try {
    w.ask('c1');
    assert.equal((await refused(() => w.rules.grant('c1', WORDS, 'page-cookie')))[0], 409, 'not answered yet');
    w.answer('c1');
    for (const words of [undefined, '', WORDS.replace('At most 2', 'At most 9')]) assert.deepEqual(await refused(() => w.rules.grant('c1', words, 'page-cookie')), [409, 'the rule reads otherwise now: read it again']);
    assert.equal((await refused(() => w.rules.grant('c1', WORDS, 'api-token')))[0], 403);
    assert.equal((await refused(() => w.rules.decline('c1', 'api-token')))[0], 403);
    w.ask('c2', 's2');
    w.answer('c2');
    const granted = w.rules.grant('c1', WORDS, 'page-cookie');
    assert.deepEqual([granted.offers, granted.rules], [[], [{ id: 'c1', kind: 'session.stop', domain: 'bakery', words: WORDS, limit: LIMIT, grantedAt: new Date(w.clock.t).toISOString(), endsAt: new Date(w.clock.t + 30 * DAY).toISOString(), used: 0 }]]);
    assert.deepEqual(w.rules.grant('c1', WORDS, 'owner-token'), granted, 'the same yes from another device changes nothing');
    assert.equal(w.log('audit.rule.grant').length, 1);
    assert.equal((await refused(() => w.rules.grant('c2', WORDS, 'page-cookie')))[0], 409, 'one stands for the bakery');
    assert.deepEqual(w.ask('c3', 's3'), { rule: 'standing' });
    w.rules.takeBack('c1', 'human', 'page-cookie');
    assert.match((await refused(() => w.rules.grant('c1', WORDS, 'page-cookie')))[1], /taken back/, 'an old page does not bring it back');
    assert.deepEqual(w.rules.decline('c2', 'page-cookie').offers, []);
    assert.deepEqual(w.rules.decline('c2', 'page-cookie').offers, []);
    assert.equal(w.log('audit.rule.decline').length, 1);
    assert.deepEqual(w.ask('c4'), { rule: 'declined' });
    w.clock.t += RULES.declinedMs;
    assert.deepEqual(w.ask('c5'), { rule: 'offered' });
  } finally { w.done(); }
});

test('H-10 AC-2, AC-6: an act a rule covers is done at once and not asked, and is on record with the rule and the credential that did it', async () => {
  const w = desk();
  try {
    assert.deepEqual([await w.act(), w.killed], [{}, []], 'no rule: it is asked');
    w.granted();
    assert.deepEqual(await w.act('s2'), { done: true, rule: 'c1', session: 's2', used: 1, perDay: 2 });
    assert.deepEqual(w.killed, ['s2']);
    const [did] = w.log('audit.rule.act');
    assert.deepEqual([did.actor, did.sessionId, did.data], ['supervisor', 's2', { rule: 'c1', credential: 'api-token', act: 'session.stop', domain: 'bakery', used: 1, perDay: 2 }]);
    const [grant] = w.log('audit.rule.grant');
    assert.deepEqual([grant.actor, grant.data.rule, grant.data.credential, grant.data.words, grant.data.limit], ['human', 'c1', 'page-cookie', WORDS, LIMIT]);
    assert.equal(w.rules.list().rules[0].used, 1);
  } finally { w.done(); }
});

test('H-10 AC-2: whatever the rule does not cover for certain is asked, with why, and nothing is sent', async () => {
  const cases: Array<[RuleWhy, (w: ReturnType<typeof desk>) => void]> = [
    ['not-idle', (w) => w.session('s2', { stateAt: new Date(w.clock.t - 24 * HOUR + 1).toISOString() })],
    ['not-idle', (w) => w.session('s2', { stateAt: undefined })],
    ['not-idle', (w) => w.session('s2', { state: 'busy' })],
    ['running', (w) => w.takes({ s1: 0, s2: RULES.quietCpuPct + 1 })],
    ['running', (w) => w.takes({ s1: 0, s2: null })],
    ['running', (w) => w.takes({ s1: 0 })],
    ['in-use', (w) => { w.hub.submitRefusal = () => 'she restarts'; }],
    ['in-use', (w) => w.hub.reported.delete('n1')],
    ['task', (w) => { w.hub.db.tasks.bySession = () => ({ id: 1 }) as never; }],
    ['asked', (w) => w.waits.add('s2')],
    ['asked', (w) => { w.ask('c2', 's2'); }],
    ['asked', (w) => { w.ask('c2', 's2'); w.answer('c2', 'keep'); }],
  ];
  for (const [why, change] of cases) {
    const w = desk();
    try {
      w.granted();
      change(w);
      assert.deepEqual([await w.act('s2'), w.killed, w.log('rule.refused').map((e) => e.data)], [{ uncovered: why }, [], [{ rule: 'c1', why }]], String(change));
    } finally { w.done(); }
  }
});

test('H-10 AC-2: another domain\'s worker is asked about, and one whose session is no worker, is gone or has ended is refused', async () => {
  const w = desk();
  try {
    w.granted();
    w.session('s2', { cwd: '/elsewhere' });
    assert.deepEqual([await w.act('s2'), w.killed], [{}, []]);
    w.session('her', { role: 'supervisor' });
    w.session('over', { state: 'exited' });
    for (const [id, status] of [['her', 400], ['gone', 404], ['over', 409]] as const) assert.equal((await refused(() => w.act(id)))[0], status, id);
    // Her say on the session is what it was: a rule spares the question and gives no power.
    assert.deepEqual(await refused(() => w.act('s1', () => { throw new HttpError(403, 'not granted'); })), [403, 'not granted']);
    assert.deepEqual([w.killed, w.log('audit.rule.act').length], [[], 0]);
  } finally { w.done(); }
});

test('H-10 AC-2: at most as many in 24 hours as the rule says, one that failed counted too, across a restart and a rule granted anew', async () => {
  let w = desk();
  try {
    w.granted();
    w.kill = async () => { throw new HttpError(409, 'node is shutting down', true); };
    assert.equal((await refused(() => w.act('s1')))[0], 409);
    assert.deepEqual(w.log('rule.failed').map((e) => e.data), [{ rule: 'c1', error: 'node is shutting down' }]);
    w.kill = async () => { throw new HttpError(504, 'no answer in time'); };
    assert.equal((await refused(() => w.act('s2')))[0], 504);
    assert.deepEqual(w.log('rule.failed').at(-1)!.data, { rule: 'c1', error: 'no answer in time', unsure: true });
    w = w.restart();
    assert.deepEqual(await w.act('s3'), { uncovered: 'used-up' });
    w.rules.takeBack('c1', 'human', 'page-cookie');
    w.granted('c2');
    assert.deepEqual([await w.act('s3'), w.rules.list().rules[0].used], [{ uncovered: 'used-up' }, 2], 'a rule granted anew is no new count');
    w.clock.t += DAY;
    assert.deepEqual(await w.act('s3'), { done: true, rule: 'c2', session: 's3', used: 1, perDay: 2 });
  } finally { w.done(); }
});

test('H-10 AC-2: a rule ends with its days, and one whose domain is renamed or gone covers nothing until the owner reads it again', async () => {
  let w = desk();
  try {
    w.granted();
    w = w.restart([domain('bakery', 'The shop')]);
    assert.deepEqual([await w.act('s2'), w.rules.list().rules[0].problem], [{ uncovered: 'changed' }, 'changed']);
    w = w.restart([domain('bakery', 'The bakery')]);
    assert.equal(w.rules.list().rules[0].problem, undefined);
    w.clock.t += 30 * DAY;
    assert.deepEqual([await w.act('s2'), w.rules.list().rules, w.killed], [{}, [], []]);
    w.clock.t += RULES.keptMs;
    w.rules.tick();
    assert.equal(w.db.state('rules.standing', (v) => v).count(), 0, 'and is forgotten a month later');
  } finally { w.done(); }
});

test('H-10 AC-3: a rule taken back holds at once: for the next act, for one between its last look and its send, and it says how many are on their way', async () => {
  const w = desk();
  try {
    w.granted();
    // Taken back while the act is being allowed: the last look is after it.
    assert.deepEqual(await w.act('s1', () => { w.rules.takeBack('c1', 'human', 'page-cookie'); }), {});
    assert.deepEqual([w.killed, w.log('audit.rule.act').length, w.rules.list().rules], [[], 0, []]);
    w.granted('c2');
    let land = (): void => {};
    w.kill = () => new Promise((r) => { land = () => r({ ok: true }); });
    const under = w.act('s2');
    assert.deepEqual(w.killed, ['s2'], 'sent in the same breath as it was counted: nothing waits in between');
    assert.deepEqual(w.rules.takeBack('c2', 'supervisor', 'api-token'), { rule: 'c2', takenBack: true, underWay: 1 });
    land();
    await under;
    assert.deepEqual(w.rules.takeBack('c2', 'human', 'page-cookie'), { rule: 'c2', takenBack: true, underWay: 0 }, 'again, it changes nothing');
    assert.deepEqual([await w.act('s3'), w.killed], [{}, ['s2']]);
    assert.deepEqual(w.log('audit.rule.take-back').map((e) => [e.actor, e.data.rule, e.data.credential]), [['human', 'c1', 'page-cookie'], ['supervisor', 'c2', 'api-token']]);
    assert.deepEqual([(await refused(() => w.rules.takeBack('nope', 'human', 'page-cookie')))[0], w.told().at(-1)], [404, { rules: [], offers: [] }]);
  } finally { w.done(); }
});

test('H-10 AC-4: no rule is drafted, granted or read for money, a word to another person, what cannot be undone or a login outside; and none for what the list does not name', async () => {
  const w = desk();
  try {
    for (const kind of PROTECTED_KINDS) {
      const p = readProposal({ kind, option: 'end' }, { ...LIMIT, amount: 5 });
      w.cards.set(kind, { id: kind, state: 'open' } as never);
      assert.deepEqual([w.rules.drafted(w.cards.get(kind)!, p), await w.rules.act(p.act, 'api-token', () => {})], [{ rule: 'refused' }, {}], kind);
      w.answer(kind);
      assert.deepEqual([w.rules.list(), await refused(() => w.rules.grant(kind, WORDS, 'page-cookie'))], [{ rules: [], offers: [] }, [409, 'no rule is offered on this card']], kind);
      assert.throws(() => readKept({ kind, domain: 'bakery', option: 'end', session: 's1', at: '', state: 'standing', limit: LIMIT, uses: [] }), kind);
    }
    for (const act of [{ kind: 'session.start', option: 'end', session: 's1' }, { kind: 'session.stop', option: 'end' }, { kind: 'session.stop', option: 'end', session: 's1', all: true }, 'end it']) assert.throws(() => readProposal(act, LIMIT), (e) => e instanceof HttpError && e.status === 400, JSON.stringify(act));
  } finally { w.done(); }
});

test('H-10 AC-5: a rule drafted without its whole limit is refused, and one that stands with none is not run: the owner is asked', async () => {
  for (const [rule, says] of [
    [{}, /idleHours.*perDay.*days/], [{ idleHours: 24, perDay: 2 }, /"days" is missing/], [{ ...LIMIT, perDay: 0 }, /"perDay" is under 1/], [{ ...LIMIT, perDay: 11 }, /over 10/],
    [{ ...LIMIT, idleHours: 1 }, /under 12/], [{ ...LIMIT, days: 91 }, /over 90/], [{ ...LIMIT, perDay: Infinity }, /perDay/], [{ ...LIMIT, days: null }, /"days" must be a number/], [{ ...LIMIT, always: true }, /always/], [null, /whole limit/],
  ] as const) assert.throws(() => readProposal({ kind: 'session.stop', option: 'end', session: 's1' }, rule), (e) => e instanceof HttpError && e.status === 400 && says.test(e.message), JSON.stringify(rule));
  const w = desk();
  try {
    w.granted();
    const file = w.db.state('rules.standing', (v) => v as Record<string, unknown>);
    for (const limit of [undefined, null, {}, { idleHours: 24, days: 30 }, { ...LIMIT, perDay: 1000 }, { ...LIMIT, only: 'on Mondays' }]) {
      file.set('c1', { ...file.get('c1')!, limit });
      assert.deepEqual([await w.act('s2'), w.killed, w.rules.list().rules[0].problem], [{ uncovered: 'no-limit' }, [], 'no-limit'], JSON.stringify(limit));
    }
    assert.equal(w.log('rule.refused').length, 6);
    assert.equal(w.rules.takeBack('c1', 'human', 'page-cookie').takenBack, true, 'and it can be taken back');
  } finally { w.done(); }
});

test('H-10: a hub that does not serve does nothing, grants nothing and takes nothing back', async () => {
  const w = desk();
  try {
    w.granted();
    w.rules.standby();
    for (const f of [() => w.act('s2'), () => w.rules.grant('c1', WORDS, 'page-cookie'), () => w.rules.decline('c1', 'page-cookie'), () => w.rules.takeBack('c1', 'human', 'page-cookie')]) assert.equal((await refused(f))[0], 503);
    assert.deepEqual([w.killed, w.rules.list().rules.length], [[], 1]);
  } finally { w.done(); }
});
