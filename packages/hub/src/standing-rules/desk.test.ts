// The owner's standing rules (H-10) on a real hub and its file: what is offered and granted, what is done under a rule and how often,
// taking back, and what is never a rule. Which acts one covers: covers.test.ts. Over HTTP, with the credentials: api/rules.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROTECTED_KINDS, type FleetEvent, type RuleWhy } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { onOutcome } from '../fleet/index.ts';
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

test('H-10 AC-2: all rules together end ten workers in 24 hours and no more, whatever each allows, also where two hubs count at once', async () => {
  const names = ['The bakery', 'The shop'], w = desk(undefined, undefined, undefined, names.map((n) => domain(n.slice(4), n))), next = w.beside();
  try {
    const many = { ...LIMIT, perDay: 10 }, id = (i: number) => `w${i}`;
    for (let i = 0; i < 12; i++) for (const at of [w, next]) at.session(id(i), { cwd: i < 6 ? '/bakery' : '/shop' });
    for (const at of [w, next]) at.takes(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [id(i), 0])));
    for (const [card, worker] of [['c1', id(0)], ['c2', id(6)]]) {
      w.ask(card, worker, many);
      w.answer(card);
      w.rules.grant(card, w.rules.list().offers[0].words, 'page-cookie');
    }
    for (let i = 0; i < 9; i++) assert.equal((await w.act(id(i)) as { done?: true }).done, true, id(i));
    // The last one of the day, asked for on both hubs: each has looked before either counts.
    let second: Promise<unknown> | undefined;
    const first = await w.act(id(9), () => { second = next.act(id(10)); });
    assert.deepEqual([first, (await second as { done?: true }).done], [{}, true]);
    assert.deepEqual([w.rules.list().rules.map((r) => r.used), await w.act(id(9)), w.killed.length + next.killed.length], [[6, 4], { uncovered: 'used-up' }, 10], 'neither rule used up what it allows by itself');
    w.clock.t += DAY;
    assert.equal((await w.act(id(9)) as { done?: true }).done, true);
  } finally { next.close(); w.done(); }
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
      assert.throws(() => readKept({ kind, domain: 'bakery', option: 'end', about: [], at: '', state: 'standing', limit: LIMIT, uses: [] }), kind);
      assert.equal(readKept({ kind: 'session.stop', domain: 'bakery', option: 'end', about: [], at: '', state: 'standing', limit: LIMIT, uses: [] }).state, 'standing', 'it is the kind that is not read');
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

test('H-10 AC-1 AC-2: a rule that can cover nothing any more makes room: it is asked, offered again in the words of now, granted, and one stands', async () => {
  const file = (w: ReturnType<typeof desk>) => w.db.state('rules.standing', (v) => v as Record<string, unknown>);
  const breaks: Array<[RuleWhy, (w: ReturnType<typeof desk>) => ReturnType<typeof desk>, string]> = [
    ['changed', (w) => w.restart([domain('bakery', 'The shop')]), WORDS.replace('The bakery', 'The shop')],
    ['no-limit', (w) => { file(w).set('c1', { ...file(w).get('c1')!, limit: { ...LIMIT, only: 'on Mondays' } }); return w; }, WORDS],
  ];
  for (const [why, change, words] of breaks) {
    let w = desk();
    try {
      w.granted();
      w = change(w);
      assert.deepEqual([await w.act('s2'), w.ask('c2', 's2')], [{ uncovered: why }, { rule: 'offered' }]);
      w.answer('c2');
      assert.deepEqual(w.rules.list().offers.map((o) => o.words), [words]);
      const { rules, offers } = w.rules.grant('c2', words, 'page-cookie');
      assert.deepEqual([rules.map((r) => [r.id, r.words, r.problem]), offers], [[['c2', words, undefined]], []], why);
      assert.deepEqual([w.log('audit.rule.grant').at(-1)!.data.replaces, file(w).get('c1')!.state], ['c1', 'ended'], 'and the log says what it took the place of');
      assert.deepEqual(await w.act('s2'), { done: true, rule: 'c2', session: 's2', used: 1, perDay: 2 });
    } finally { w.done(); }
  }
});

test('H-10 AC-3: once a rule is taken back, no card from before offers the same again; one asked since does', () => {
  const w = desk();
  try {
    for (const [id, session] of [['c1', 's1'], ['c2', 's2'], ['c3', 's3']]) { w.ask(id, session); w.answer(id); w.clock.t += 1; }
    w.rules.grant('c3', WORDS, 'page-cookie');
    w.clock.t += 1;
    w.rules.takeBack('c3', 'human', 'page-cookie');
    assert.deepEqual(w.rules.list(), { rules: [], offers: [] });
    w.clock.t += 1;
    assert.deepEqual(w.ask('c4', 's2'), { rule: 'offered' });
    w.answer('c4');
    assert.deepEqual(w.rules.list().offers.map((o) => o.id), ['c4']);
  } finally { w.done(); }
});

test('H-10 AC-2: two hubs of a release share the file: a rule taken back on one holds on the other, and the last use of the day is done once', async () => {
  const w = desk(), next = w.beside();
  try {
    w.granted('c1', { ...LIMIT, perDay: 1 });
    // Both have found the rule and allowed the act before either counts it: the count reads the file again.
    let second: Promise<unknown> | undefined;
    const first = await w.act('s1', () => { second = next.act('s2'); });
    assert.deepEqual([first, await second, w.killed, next.killed], [{}, { done: true, rule: 'c1', session: 's2', used: 1, perDay: 1 }, [], ['s2']]);
    assert.deepEqual(await w.act('s3'), { uncovered: 'used-up' });
    w.clock.t += DAY;
    assert.deepEqual(await w.act('s3', () => { next.rules.takeBack('c1', 'human', 'page-cookie'); }), {}, 'taken back over there between its last look and its count');
    assert.deepEqual([await w.act('s3'), w.killed, w.log('audit.rule.act').length], [{}, [], 1]);
  } finally { next.close(); w.done(); }
});

test('H-10 AC-2: a worker that a rule is ending is ended once: a second request meanwhile is refused, and takes nothing of the limit', async () => {
  const w = desk();
  try {
    w.granted();
    const lands: Array<() => void> = [];
    w.kill = () => new Promise((r) => { lands.push(() => r({ ok: true })); });
    const both = [w.act('s2'), refused(() => w.act('s2')).then(([status]) => status, () => 'it was not refused')] as const;
    for (const land of lands) land();
    await both[0];
    assert.equal(await both[1], 409);
    assert.deepEqual([w.killed, w.log('audit.rule.act').length, w.rules.list().rules[0].used], [['s2'], 1, 1]);
  } finally { w.done(); }
});

test('H-10 AC-1 AC-2: with «drives every worker» off, one worker granted to her by itself makes a rule possible in its domain, for as long as it runs', () => {
  const w = desk();
  try {
    w.drive(false);
    assert.deepEqual(w.ask('c1'), { rule: 'not-allowed' });
    w.answer('c1');
    w.session('s2', { cwd: '/elsewhere', grant: 'drive' });
    assert.deepEqual([w.ask('c2'), w.rules.list().offers], [{ rule: 'not-allowed' }, []], 'one of another domain says nothing about the bakery');
    w.session('s2', { grant: 'drive' });
    assert.deepEqual([w.ask('c3'), w.rules.list().offers.map((o) => o.id)], [{ rule: 'offered' }, ['c1']]);
    assert.equal(w.rules.grant('c1', WORDS, 'page-cookie').rules[0].problem, undefined);
    w.session('s2', { grant: 'drive', state: 'exited' });
    assert.equal(w.rules.list().rules[0].problem, 'not-allowed');
  } finally { w.done(); }
});

test('H-10 AC-1: a rule granted on another hub while this one writes down how its card ended still stands', () => {
  const w = desk(), next = w.beside();
  try {
    w.ask('c1');
    w.cards.set('c1', { ...w.cards.get('c1')!, state: 'answered', answer: { option: 'end', by: 'human', at: new Date(w.clock.t).toISOString() } });
    // This hub has read its records and now asks how the card ended: the owner grants over there, before it writes.
    const get = w.cards.get.bind(w.cards);
    let granted = false;
    w.cards.get = (id) => { if (!granted) { granted = true; next.rules.grant('c1', WORDS, 'page-cookie'); } return get(id); };
    w.rules.tick();
    assert.deepEqual([granted, w.rules.list().rules.map((r) => r.id)], [true, ['c1']]);
  } finally { next.close(); w.done(); }
});

test('H-10 AC-1: a rule is offered a whole day after an answer that came as late as a card can wait, also once the desk of cards forgot it', () => {
  const w = desk();
  try {
    w.ask('c1');
    w.clock.t += 30 * DAY - HOUR;
    w.answer('c1');
    w.cards.delete('c1');
    w.clock.t += DAY - 1;
    w.rules.tick();
    assert.deepEqual(w.rules.list().offers.map((o) => o.id), ['c1']);
  } finally { w.done(); }
});

test('H-10: a card that offers no rule and holds nobody back is forgotten with the next look, however many she asked', () => {
  const w = desk();
  try {
    for (let i = 0; i < 50; i++) {
      w.ask(`over${i}`);
      w.cards.set(`over${i}`, { ...w.cards.get(`over${i}`)!, state: 'expired', until: new Date(w.clock.t).toISOString() });
    }
    w.ask('yes', 's2', null);
    w.answer('yes');
    w.ask('waits', 's3');
    w.rules.tick();
    assert.deepEqual([...w.db.state('rules.standing', (v) => v).all().keys()], ['waits']);
  } finally { w.done(); }
});

test('H-10 AC-6: an act under a rule tells whoever counts it whether it went through', async () => {
  const w = desk();
  try {
    w.granted();
    const went: boolean[] = [];
    w.hub.bus.on('event', (e: FleetEvent) => { if (e.kind === 'audit.rule.act') onOutcome(e, (done) => went.push(done)); });
    await w.act('s1');
    w.kill = async () => { throw new HttpError(504, 'no answer in time'); };
    await refused(() => w.act('s2'));
    assert.deepEqual(went, [true, false]);
  } finally { w.done(); }
});

test('H-10 AC-2, AC-6: her own session has on record what she did under a rule, with the worker\'s name, once its computer answered: ended, not ended, or nobody knows; an act that is asked leaves nothing there', async () => {
  const w = desk();
  try {
    const hers = () => w.db.sessionEvents('her').map((e) => [e.kind, e.actor, e.data]);
    w.session('her', { role: 'supervisor', name: 'Lysica' });
    w.granted();
    w.session('s1', { state: 'busy' });
    assert.deepEqual([await w.act('s1'), hers()], [{ uncovered: 'not-idle' }, []]);
    let answer = () => {};
    w.kill = () => new Promise((resolve) => { answer = () => resolve({ ok: true }); });
    const act = w.act('s2');
    assert.deepEqual([w.killed, hers()], [['s2'], []], 'not before its computer said so');
    answer();
    await act;
    assert.deepEqual(hers(), [['rule.used', 'supervisor', { rule: 'c1', worker: 's2', name: 's2' }]]);
    const later = async (kill: () => Promise<unknown>) => { w.clock.t += DAY; w.session('s3'); w.takes({ s3: 0 }); w.kill = kill; };
    await later(async () => { throw new HttpError(409, 'its computer is away', true); });
    await refused(() => w.act('s3'));
    assert.deepEqual(hers().at(-1), ['rule.used', 'supervisor', { rule: 'c1', worker: 's3', name: 's3', failed: true }]);
    await later(async () => { throw new HttpError(504, 'no answer in time'); });
    await refused(() => w.act('s3'));
    assert.deepEqual(hers().at(-1)![2], { rule: 'c1', worker: 's3', name: 's3', failed: true, unsure: true });
    // What was done is told as done, also where that could not be written down.
    await later(async () => ({ ok: true }));
    const event = w.hub.event.bind(w.hub);
    w.hub.event = (e) => { if (e.kind === 'rule.used') throw new Error('the disk is full'); return event(e); };
    assert.equal((await w.act('s3') as { done?: boolean }).done, true);
  } finally { w.done(); }
});
