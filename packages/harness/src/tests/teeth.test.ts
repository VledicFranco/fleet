// Harness library · tests: teeth. What the other test files left a flipped comparison or constant free to change in the
// library's pure core (policy/decide.ts, belief/integrity.ts, belief/pooling.ts, world/apply.ts).
// A mutation run (in the repository this library was first written in) changed those four files one comparison or
// constant at a time and ran every test against each change; the behaviours here are the ones it found nobody held. Each is something a deployment relies on
// (why a harness was passed over, where a boundary falls, what a number in a table means), with values worked by hand.
import assert from 'node:assert/strict';
import test from 'node:test';
import { seeded } from '../evals/index.ts';
import {
  add,
  ANY,
  type AnyEvent,
  applyOps,
  artifact,
  attach,
  competence,
  type Competence,
  decideEffect,
  DEFAULT_CEILINGS,
  DEFAULT_EFFECTS,
  DEFAULT_POOLING,
  defaultTrust,
  directive,
  type EffectRules,
  type Evidence,
  fitDiscount,
  type GoalSpec,
  harness,
  type Harness,
  type HarnessSpec,
  ids,
  INTEGRITY,
  type Integrity,
  invalidate,
  isIntegrity,
  isWorldEvent,
  type LabelledOp,
  openGoal,
  policy,
  type Policy,
  pool,
  project,
  PROPOSE_UNTAINTED,
  type Rank,
  region,
  route,
  type RouteInput,
  type Routing,
  solved,
  supersede,
  type Support,
  trustOf,
} from '../index.ts';
import { CRM, FULL, NO_CRM, NOTES, TAXONOMY } from './kit.ts';

// ── policy/decide.ts: where a goal goes ──────────────────────────────────────────────────────────────────────────────

const DEALS = region('lookup', 'crm.deals');

/** A harness that only declares itself: these tests are about who is asked, never about what it answers. */
const desk = (id: string, over: Partial<HarnessSpec<Record<never, never>>> = {}): Harness => harness({ id, summary: 'zzz', regions: [DEALS], run: () => ({ claim: solved() }), ...over });

const asked = (over: Partial<GoalSpec> = {}) => openGoal({ text: 'amount deal', from: 'principal', grant: FULL, region: DEALS, ...over }, 'g1');

const going = (among: readonly Harness[], over: Partial<RouteInput> = {}): Routing =>
  route({ goal: asked(), view: project([], 0), among, competence: competence(), policy: policy(TAXONOMY), from: null, tried: new Set(), random: () => 0.5, ...over });

const names = (routing: Routing): string[] => routing.candidates.map((c) => c.harness.declares.id);

const ranking = (rank: Rank, resemblance = 0.15): Policy => policy(TAXONOMY, { routing: { rank, resemblance } });

test('a harness that may not take a goal is told apart by why: already tried, not allowed from here, another place, the grant, the taint, its own no', () => {
  const among = [
    desk('tried-once'),
    desk('barred'),
    desk('elsewhere', { regions: [region('explain', 'rules')] }),
    harness({ id: 'needs-crm', summary: 'zzz', regions: [DEALS], uses: { crm: CRM }, run: () => ({ claim: solved() }) }),
    desk('records-only', { floor: 'record' }),
    desk('says-no', { accepts: () => false }),
    // the place is said first, so «nobody does that» is told from «the one that does may not, for this request»
    harness({ id: 'elsewhere-and-may-not', summary: 'zzz', regions: [region('explain', 'rules')], uses: { crm: CRM }, floor: 'record', run: () => ({ claim: solved() }) }),
    desk('taker'),
  ];
  const allowed = among.map((h) => h.declares.id).filter((id) => id !== 'barred');
  const routing = going(among, { goal: asked({ grant: NO_CRM }), policy: policy(TAXONOMY, { transitions: { mode: 'closed', allow: { start: allowed } } }), tried: new Set(['tried-once']) });
  assert.deepEqual(routing.rejected, [
    { harness: 'tried-once', why: 'tried' },
    { harness: 'barred', why: 'transition' },
    { harness: 'elsewhere', why: 'region' },
    { harness: 'needs-crm', why: 'grant' },
    { harness: 'records-only', why: 'taint' },
    { harness: 'says-no', why: 'declined' },
    { harness: 'elsewhere-and-may-not', why: 'region' },
  ]);
  assert.deepEqual(names(routing), ['taker']);
});

test('a goal that names no place goes by its words: a harness is taken at the resemblance the policy asks and not under it, and the routing says how it was matched', () => {
  const knowsHalf = desk('knows-half', { understands: ['deal'] });
  const byWords = (text: string) => going([knowsHalf], { goal: asked({ region: undefined, text }), policy: ranking('mean', 0.5) });
  // one of the goal's two words: exactly the half the policy asks
  assert.deepEqual(
    byWords('amount deal').candidates.map((c) => [c.harness.declares.id, c.by, c.fit]),
    [['knows-half', 'words', 0.5]],
  );
  // one of three: under it, and «nobody does that» is the answer
  assert.deepEqual(byWords('amount deal currency').rejected, [{ harness: 'knows-half', why: 'region' }]);
  // a goal that names its place is matched by it, whatever its words
  assert.deepEqual(
    going([knowsHalf]).candidates.map((c) => [c.by, c.fit]),
    [['region', 6]],
  );
});

test('what a harness has shown outranks how closely it declared the place, which only breaks near-ties', () => {
  const among = [desk('generalist', { regions: [region('lookup', 'crm')] }), desk('specialist')];
  const order = (shown: Competence, rules: Policy): string[] => names(going(among, { competence: shown, policy: rules }));
  // nothing shown yet: the closer declaration goes first
  assert.deepEqual(order(competence(), ranking('mean')), ['specialist', 'generalist']);
  // four verified successes in five (0.786 against the untried harness's 0.75) are worth more than the two steps of fit between them
  const shown = competence();
  for (const success of [true, true, true, true, false]) shown.record('generalist', DEALS, success);
  assert.deepEqual(order(shown, ranking('mean')), ['generalist', 'specialist']);
  // read with the benefit of the doubt, which is what a deployment starts with, the untried one is still tried first
  assert.deepEqual(order(shown, policy(TAXONOMY)), ['specialist', 'generalist']);
});

test('for a goal that names no place, knowing all of its words instead of half is worth more than one verified success and less than two', () => {
  const among = [desk('knows-half', { understands: ['deal'] }), desk('knows-all', { understands: ['amount', 'deal'] })];
  const order = (successes: number): string[] => {
    const shown = competence();
    for (let i = 0; i < successes; i++) shown.record('knows-half', region(ANY, ANY), true);
    return names(going(among, { goal: asked({ region: undefined }), competence: shown, policy: ranking('mean') }));
  };
  assert.deepEqual(order(0), ['knows-all', 'knows-half']);
  assert.deepEqual(order(1), ['knows-all', 'knows-half']);
  assert.deepEqual(order(2), ['knows-half', 'knows-all']);
});

test('the policy says how what was shown is read: as it stands, with the benefit of the doubt, or as a draw, and chance is read only for a draw', () => {
  const shown = competence();
  for (let i = 0; i < 10; i++) shown.record('seasoned', DEALS, i < 8);
  const reading = (rank: Rank) => {
    const chance = seeded(11);
    let reads = 0;
    const routing = going([desk('seasoned'), desk('untried')], {
      competence: shown,
      policy: ranking(rank),
      random: () => {
        reads += 1;
        return chance();
      },
    });
    return { reads, shown: Object.fromEntries(routing.candidates.map((c) => [c.harness.declares.id, Math.round(c.competence * 1e6) / 1e6])) };
  };
  // eight successes in ten on a prior of 1.5 and 0.5: 9.5 of 12; the untried harness has its prior alone: 1.5 of 2
  assert.deepEqual(reading('mean'), { reads: 0, shown: { seasoned: 0.791667, untried: 0.75 } });
  // plus one standard deviation (0.1126 and 0.25), which is wide for the untried one and never past 1
  assert.deepEqual(reading('optimistic'), { reads: 0, shown: { seasoned: 0.904303, untried: 1 } });
  const drawn = reading('sample');
  const again = seeded(11);
  assert.ok(drawn.reads > 0, 'a draw reads the source of chance');
  assert.deepEqual(drawn.shown, { seasoned: Math.round(shown.sample('seasoned', DEALS, again) * 1e6) / 1e6, untried: Math.round(shown.sample('untried', DEALS, again) * 1e6) / 1e6 });
});

// ── policy/decide.ts: what happens to a proposed change ──────────────────────────────────────────────────────────────

test('only a change is ever performed or held: a read or a model call proposed as one is refused, granted and endorsed or not', () => {
  for (const effect of ['read', 'model'] as const)
    assert.deepEqual(decideEffect(DEFAULT_EFFECTS, { capability: CRM.name, taint: 'record' }, effect, true, true), { decision: 'refuse', why: 'not_an_effect' });
});

test("a capability named like something every object inherits gets its kind's rule, never a rule read off the table's prototype", () => {
  // found while wiring the rule into a deployment's agent turn: with a table present, `constructor` read as a rule had no
  // floor and no `endorse`, so a change driven by untrusted text was performed
  const tables: EffectRules[] = [
    { ...PROPOSE_UNTAINTED, byCapability: {} },
    { ...PROPOSE_UNTAINTED, byCapability: { 'x.write': { minTaint: 'principal', endorse: 'always', refuseBelow: 'model' } } },
  ];
  for (const rules of tables)
    for (const capability of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf']) {
      assert.deepEqual(decideEffect(rules, { capability, taint: 'untrusted' }, 'write', true, false), { decision: 'refuse', why: 'tainted' }, capability);
      assert.deepEqual(decideEffect(rules, { capability, taint: 'record' }, 'write', true, false), { decision: 'hold', why: 'always_endorsed' }, capability);
      assert.deepEqual(decideEffect(rules, { capability, taint: 'untrusted' }, 'external', true, false), { decision: 'refuse', why: 'tainted' }, capability);
    }
});

test("a proposed change, row by row: the grant first, then a person's yes, then its kind's rule read from its taint", () => {
  const never: EffectRules = { ...DEFAULT_EFFECTS, byCapability: { [NOTES.name]: { minTaint: 'principal', endorse: 'never' } } };
  const of = (rules: EffectRules, capability: string, effect: 'write' | 'external', taint: 'untrusted' | 'model' | 'principal' | 'record', granted = true, endorsed = false) =>
    decideEffect(rules, { capability, taint }, effect, granted, endorsed);
  // not granted: no yes performs it
  assert.deepEqual(of(DEFAULT_EFFECTS, 'x.write', 'write', 'record', false, true), { decision: 'refuse', why: 'not_granted' });
  // a write driven by the person's own words goes through; one a model drove waits for a person, whose yes performs it
  assert.deepEqual(of(DEFAULT_EFFECTS, 'x.write', 'write', 'principal'), { decision: 'perform', why: 'allowed' });
  assert.deepEqual(of(DEFAULT_EFFECTS, 'x.write', 'write', 'model'), { decision: 'hold', why: 'tainted' });
  assert.deepEqual(of(DEFAULT_EFFECTS, 'x.write', 'write', 'model', true, true), { decision: 'perform', why: 'endorsed' });
  // what reaches someone outside always waits, whoever drove it
  assert.deepEqual(of(DEFAULT_EFFECTS, 'x.send', 'external', 'record'), { decision: 'hold', why: 'always_endorsed' });
  // a capability with a rule of its own is decided by it: under its taint the change is refused, not offered
  assert.deepEqual(of(never, NOTES.name, 'write', 'model'), { decision: 'refuse', why: 'tainted' });
  assert.deepEqual(of(never, NOTES.name, 'write', 'principal'), { decision: 'perform', why: 'allowed' });
  assert.deepEqual(of(never, 'x.write', 'write', 'model'), { decision: 'hold', why: 'tainted' });
});

// ── belief/integrity.ts: the labels and their ceilings ───────────────────────────────────────────────────────────────

test('`isIntegrity` knows the four labels and nothing else', () => {
  for (const label of INTEGRITY) assert.equal(isIntegrity(label), true);
  for (const other of ['', 'Record', 'admin', 3, null, undefined, ['record'], { integrity: 'record' }]) assert.equal(isIntegrity(other), false, JSON.stringify(other) ?? 'undefined');
});

test("the signed-in person's word is believed up to 0.9, for a claim and against it", () => {
  const trust = defaultTrust();
  assert.equal(trustOf({ certainty: 'established', integrity: 'principal', by: 'h' }, trust), 0.9);
  assert.ok(Math.abs(trustOf({ certainty: 'ruled_out', integrity: 'principal', by: 'h' }, trust) - 0.1) < 1e-12);
  // under its ceiling a label is read as it stands
  assert.equal(trustOf({ certainty: 'likely', integrity: 'principal', by: 'h' }, trust), 0.7);
});

test('a ceiling set under one half is read as one half: no table makes a source speak against what it says', () => {
  const low = defaultTrust({}, { ...DEFAULT_CEILINGS, untrusted: 0.2 });
  assert.equal(trustOf({ certainty: 'established', integrity: 'untrusted', by: 'h' }, low), 0.5);
  assert.equal(trustOf({ certainty: 'ruled_out', integrity: 'untrusted', by: 'h' }, low), 0.5);
});

// ── belief/pooling.ts: several statements, one belief ────────────────────────────────────────────────────────────────

const says = (root: string, p: number, side: Support['side'] = 'for', tier?: Support['tier']): Support => ({ root, p, side, ...(tier ? { tier } : {}) });

test('a second independent root is worth 0.65 of the first, and a third as much again', () => {
  // a statement at 0.8 is odds of 4 to 1; n roots are odds of 4 to the power 1 + 0.65 (n - 1): 9.85 to 1, then 24.25 to 1
  assert.ok(Math.abs(pool([says('a', 0.8), says('b', 0.8)]).p - 0.907827) < 1e-6);
  assert.ok(Math.abs(pool([says('a', 0.8), says('b', 0.8), says('c', 0.8)]).p - 0.960398) < 1e-6);
});

test('a conflict starts where both sides hold a statement at 0.6, and roots are counted on each side apart', () => {
  assert.equal(pool([says('a', 0.6), says('b', 0.6, 'against')]).conflict, true);
  assert.equal(pool([says('a', 0.9), says('b', 0.59, 'against')]).conflict, false);
  // two roots for (one of them said twice), one against
  assert.deepEqual(pool([says('a', 0.8), says('a', 0.7), says('b', 0.8), says('c', 0.8, 'against')]).roots, { for: 2, against: 1 });
  assert.deepEqual(pool([says('a', 0.8, 'against'), says('b', 0.8, 'against'), says('c', 0.8)]).roots, { for: 1, against: 2 });
});

test('what a kind of source adds stops at its ceiling wherever the ceiling is: at 0.6, and at nothing when it is under the prior', () => {
  const weak = { name: 'weak', ceiling: 0.6 };
  assert.equal(pool([says('a', 0.6, 'for', weak), says('b', 0.6, 'for', weak)]).p, 0.6);
  // a kind of source capped under one half adds nothing: it never turns a statement for a claim into one against it
  assert.equal(pool([says('a', 0.8, 'for', { name: 'weaker', ceiling: 0.4 })]).p, 0.5);
});

test("a root a record vouches for stays the record's when a model restates it, before or after, as sure as the record was", () => {
  const record = { name: 'record', ceiling: 0.99 };
  const model = { name: 'model', ceiling: 0.75 };
  // a record's reading of one deal, a model's restatement of that reading, and a second thing the model read
  const said = [says('crm:1', 0.7, 'for', record), says('crm:1', 0.7, 'for', model), says('crm:2', 0.7, 'for', model)];
  const pooled = pool(said);
  // one root of each kind: odds of 7 to 3 to the power 1.65, which is 0.802; counted as two of the model's it would stop at 0.75
  assert.ok(Math.abs(pooled.p - 0.801873) < 1e-6, `${pooled.p}`);
  assert.deepEqual(pooled.roots, { for: 2, against: 0 });
  // the model first, or last: the same belief (it was 0.75 with the model first until the statements had one order)
  assert.equal(pool([said[1], said[0], said[2]] as Support[]).p, pooled.p);
  assert.equal(pool([said[2], said[1], said[0]] as Support[]).p, pooled.p);
  // two roots at one belief: the better kind is the one counted in full, so a kind that may add nothing takes nothing away
  const stranger = { name: 'stranger', ceiling: 0.5 };
  assert.equal(pool([says('web:1', 0.7, 'for', stranger), says('crm:1', 0.7, 'for', record)]).p, 0.7);
  assert.equal(pool([says('crm:1', 0.7, 'for', record), says('web:1', 0.7, 'for', stranger)]).p, 0.7);
  // a statement of no kind has no ceiling, the highest there is: it is the one kept for its root, first or last
  const bare = says('crm:1', 0.9);
  const capped = says('crm:1', 0.9, 'for', model);
  assert.equal(pool([bare, capped]).p, 0.9);
  assert.equal(pool([capped, bare]).p, 0.9);
  // one root under two kinds with the same ceiling: the kind's name decides which it counts in, the same in every order.
  // Counted in `archive` the two roots add under two ceilings (odds of 49 to the power 1.65); in `record` under one, 0.99.
  const archive = { name: 'archive', ceiling: 0.99 };
  const twins = [says('a', 0.98, 'for', archive), says('a', 0.98, 'for', record), says('b', 0.98, 'for', record)];
  for (const order of [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ])
    assert.ok(Math.abs(pool(order.map((i) => twins[i] as Support)).p - 0.998376) < 1e-6, `${order}: ${pool(order.map((i) => twins[i] as Support)).p}`);
});

test('a belief is the same whatever order its statements arrived in: 400 generated claims, each shuffled five ways', () => {
  const chance = seeded(11);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(chance() * xs.length)] as T;
  // two kinds share a ceiling, so a name has to break ties, and one may add nothing, so which root counts in full shows
  const tiers = [
    undefined,
    { name: 'record', ceiling: 0.99 },
    { name: 'archive', ceiling: 0.99 },
    { name: 'model', ceiling: 0.75 },
    { name: 'person', ceiling: 0.9 },
    { name: 'stranger', ceiling: 0.5 },
  ];
  for (let n = 0; n < 400; n++) {
    // few roots and few strengths, so the same root under two kinds and two roots at one strength both happen often
    const claim = Array.from({ length: 2 + Math.floor(chance() * 6) }, () => says(pick(['a', 'b', 'c']), pick([0.55, 0.7, 0.7, 0.98, 0.98]), pick(['for', 'for', 'against'] as const), pick(tiers)));
    for (const policy of [DEFAULT_POOLING, { ...DEFAULT_POOLING, mode: 'per_root' as const }, { ...DEFAULT_POOLING, mode: 'naive' as const }]) {
      const first = pool(claim, policy);
      for (let k = 0; k < 5; k++) {
        const shuffled = [...claim]
          .map((s) => ({ s, at: chance() }))
          .sort((x, y) => x.at - y.at)
          .map((x) => x.s);
        assert.deepEqual(pool(shuffled, policy), first, `claim ${n}, ${policy.mode}: ${JSON.stringify(shuffled)}`);
      }
    }
  }
});

test('claims with one root each say nothing of what a second root is worth: the fit keeps the default, whatever the candidates', () => {
  const alone = [
    { supports: [says('a', 0.8)], correct: true },
    { supports: [says('b', 0.6)], correct: false },
  ];
  assert.equal(fitDiscount(alone), 0.65);
  assert.equal(fitDiscount(alone, [1, 0.8, 0.5, 0.2]), 0.65);
  assert.equal(fitDiscount([]), 0.65);
  assert.equal(fitDiscount(alone, []), 0.65);
  // one claim with a second root is enough to tell the candidates apart: the best of those given, whatever the default
  const twice = [...alone, { supports: [says('a', 0.8), says('b', 0.8)], correct: true }];
  assert.equal(fitDiscount(twice), 1);
  assert.equal(fitDiscount(twice, [0.2, 0.35]), 0.35);
  assert.equal(fitDiscount(twice, [0.35, 0.2]), 0.35);
});

test('the more the sources err together, the less a second one is worth: the fit walks down every step it may choose', () => {
  // four sources at 0.75 per claim; `shared` is how often each repeats one common reading instead of looking for itself
  const graded = (shared: number) => {
    const chance = seeded(3);
    return Array.from({ length: 1500 }, () => {
      const truth = chance() < 0.5;
      const common = chance() < 0.75 ? truth : !truth;
      return { supports: Array.from({ length: 4 }, (_x, i) => says(`r${i}`, 0.75, (chance() < shared ? common : chance() < 0.75 ? truth : !truth) ? 'for' : 'against')), correct: truth };
    });
  };
  assert.deepEqual(
    [0, 0.3, 0.4, 0.5, 0.6, 0.8].map((shared) => fitDiscount(graded(shared))),
    [1, 0.8, 0.65, 0.5, 0.35, 0.2],
  );
});

// ── world/apply.ts: what a batch of operations may change ────────────────────────────────────────────────────────────

const read = (id: string, root: string, integrity: Integrity): AnyEvent =>
  ({ type: 'evidence', evidence: { id, root, integrity, source: { capability: 'c', call: 'get' }, by: 'h', at: 1 } satisfies Evidence }) as AnyEvent;

const amount = (value: number, predicate = 'amount') => ({ subject: 'deal:1', predicate, value });

/** A log, and a way to apply a batch of operations to it as one harness. */
function world(start: AnyEvent[] = []) {
  const log: AnyEvent[] = [...start];
  const counter = ids();
  let at = 10;
  return {
    log,
    write(by: string, ops: readonly LabelledOp[], stamp: { ceiling?: Integrity } = {}) {
      const applied = applyOps(log, ops, { by, at: at++, ids: counter, ...stamp });
      log.push(...applied.events);
      return applied.events.map((e) => (e.type === 'refused' ? `${e.op}:${e.why}` : e.type));
    },
    view: () => project(log, 1000),
  };
}

test('two records that agree are believed 0.99 and a third adds nothing: the most a record may be believed', () => {
  const w = world([read('e1', 'crm:1', 'record'), read('e2', 'crm:2', 'record'), read('e3', 'crm:3', 'record')]);
  w.write('a', [add({ claim: amount(100), certainty: 'established', evidence: ['e1'] })]);
  assert.equal(w.view().belief('deal:1', 'amount')?.p, 0.97, 'one record is believed as its label says');
  w.write('b', [add({ claim: amount(100), certainty: 'established', evidence: ['e2'] })]);
  assert.equal(w.view().belief('deal:1', 'amount')?.p, 0.99);
  w.write('c', [add({ claim: amount(100), certainty: 'established', evidence: ['e3'] })]);
  assert.deepEqual([w.view().belief('deal:1', 'amount')?.p, w.view().belief('deal:1', 'amount')?.roots], [0.99, 3]);
});

test('a fact replaced earlier in a batch no longer stands for the rest of it: it is not replaced twice, retracted or built on', () => {
  const w = world([read('e1', 'crm:1', 'record')]);
  w.write('h', [add({ claim: amount(100), certainty: 'established', evidence: ['e1'] })]);
  const batch = w.write('h', [
    supersede('f1', { claim: amount(120), certainty: 'established', evidence: ['e1'] }),
    supersede('f1', { claim: amount(130), certainty: 'established', evidence: ['e1'] }),
    invalidate('f1', 'again'),
    add({ claim: amount(1, 'fee'), certainty: 'likely', derivedFrom: ['f1'] }),
  ]);
  assert.deepEqual(batch, ['fact', 'supersede:not_live', 'invalidate:not_live', 'add:not_live']);
  assert.equal(w.view().belief('deal:1', 'amount')?.value, 120);
});

test('an operation that is not applied as written is refused by name: which operation, and why', () => {
  const w = world([read('e1', 'crm:1', 'record'), read('e2', 'upload:1', 'untrusted')]);
  w.write('code', [add({ claim: amount(100), certainty: 'established', evidence: ['e1'] }), add({ claim: amount(7, 'fee'), certainty: 'likely', evidence: ['e1'] })]);
  w.write('code', [invalidate('f2', 'wrong')]);
  const other = { claim: amount(999), certainty: 'established' as const };
  const refusals = w.write('other', [
    supersede('f99', { ...other, evidence: ['e1'] }),
    supersede('f2', { ...other, evidence: ['e1'] }),
    supersede('f1', { ...other, evidence: ['nope'] }),
    supersede('f1', { ...other, evidence: ['e2'] }),
    invalidate('f99', 'gone'),
    invalidate('f2', 'again'),
    invalidate('f1', 'says who', ['nope']),
    invalidate('f1', 'a document says so', ['e2']),
    attach('f99', ['e1']),
    attach('f1', ['nope']),
    attach('f1', []),
    attach('f1', ['e2']),
  ]);
  assert.deepEqual(refusals, [
    'supersede:unknown_fact',
    'supersede:not_live',
    'supersede:unknown_evidence',
    // not trusted enough to replace it: refused, and written beside the fact it disputes
    'supersede:lower_integrity',
    'fact',
    'invalidate:unknown_fact',
    'invalidate:not_live',
    'invalidate:unknown_evidence',
    'invalidate:lower_integrity',
    'attach:unknown_fact',
    'attach:unknown_evidence',
    'attach:unknown_evidence',
    'attach:lower_integrity',
  ]);
  assert.deepEqual([w.view().status('f1'), w.view().fact('f1')?.integrity, w.view().belief('deal:1', 'amount')?.value], ['live', 'record', 100]);
});

test("what a harness writes into the log is cut to a length: a retraction's reason, an artifact's kind, reference and title, a directive's text", () => {
  const long = 'x'.repeat(600);
  const w = world([read('e1', 'crm:1', 'record')]);
  w.write('h', [add({ claim: amount(100), certainty: 'likely', evidence: ['e1'] })]);
  w.write('h', [invalidate('f1', long), artifact(long, long, long), directive('constraint', long)]);
  const reason = w.log.flatMap((e) => (isWorldEvent(e) && e.type === 'invalidated' ? [e.reason.length] : []));
  const [made] = w.view().artifacts;
  assert.deepEqual([reason, made?.kind.length, made?.ref.length, made?.title?.length, w.view().directives[0]?.text.length], [[200], 80, 500, 200, 500]);
});
