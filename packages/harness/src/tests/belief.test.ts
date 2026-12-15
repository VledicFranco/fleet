// Harness library · tests: belief. Labels and their calibration, the integrity lattice, how much one fact is believed,
// and how several statements of one claim become one belief. The properties that keep a wrong belief from becoming a
// sure one are checked as properties, over many generated inputs, with a seeded source of chance.
import assert from 'node:assert/strict';
import test from 'node:test';
import { seeded } from '../evals/index.ts';
import {
  atLeast,
  CERTAINTY,
  DEFAULT_CEILINGS,
  DEFAULT_POOLING,
  defaultTrust,
  fitCalibration,
  fitDiscount,
  type Graded,
  INTEGRITY,
  labelFor,
  meet,
  meetAll,
  pool,
  PRIOR_CALIBRATION,
  type Support,
  trustOf,
} from '../index.ts';

test('the integrity labels are a chain under `meet`: commutative, associative, idempotent, with `record` as identity', () => {
  for (const a of INTEGRITY) {
    assert.equal(meet(a, a), a);
    assert.equal(meet(a, 'record'), a);
    assert.equal(meet(a, 'untrusted'), 'untrusted');
    for (const b of INTEGRITY) {
      assert.equal(meet(a, b), meet(b, a));
      assert.equal(atLeast(a, meet(a, b)), true);
      for (const c of INTEGRITY) assert.equal(meet(meet(a, b), c), meet(a, meet(b, c)));
    }
  }
  assert.equal(meetAll([]), 'record');
  assert.equal(meetAll(['record', 'model', 'principal']), 'model');
});

test("a source's ceiling bounds how far it moves belief, for a claim and against it", () => {
  const trust = defaultTrust();
  assert.equal(trustOf({ certainty: 'established', integrity: 'untrusted', by: 'h' }, trust), 0.5);
  assert.equal(trustOf({ certainty: 'established', integrity: 'model', by: 'h' }, trust), 0.75);
  assert.equal(trustOf({ certainty: 'established', integrity: 'record', by: 'h' }, trust), PRIOR_CALIBRATION.established);
  // text nobody vouched for can no more rule a claim out than rule it in; a model's «ruled out» weighs what its «established» does
  assert.equal(trustOf({ certainty: 'ruled_out', integrity: 'untrusted', by: 'h' }, trust), 0.5);
  assert.equal(trustOf({ certainty: 'ruled_out', integrity: 'model', by: 'h' }, trust), 0.25);
  assert.equal(trustOf({ certainty: 'ruled_out', integrity: 'record', by: 'h' }, trust), PRIOR_CALIBRATION.ruled_out);
  // whatever the label, no source moves belief further from one half than its ceiling
  for (const integrity of INTEGRITY)
    for (const certainty of CERTAINTY) {
      const ceiling = Math.max(0.5, DEFAULT_CEILINGS[integrity]);
      const p = trustOf({ certainty, integrity, by: 'h' }, trust);
      assert.ok(p <= ceiling && p >= 1 - ceiling, `${integrity} ${certainty}`);
    }
});

test('a harness with its own table is read through it', () => {
  const humble = { ...PRIOR_CALIBRATION, established: 0.7 };
  const trust = defaultTrust({ boaster: humble });
  assert.equal(trustOf({ certainty: 'established', integrity: 'record', by: 'boaster' }, trust), 0.7);
  assert.equal(trustOf({ certainty: 'established', integrity: 'record', by: 'other' }, trust), PRIOR_CALIBRATION.established);
});

test('a fitted table follows the outcomes, stays ordered, and stays near the prior with few of them', () => {
  const graded: Graded[] = [];
  for (let i = 0; i < 200; i++) graded.push({ label: 'established', correct: i % 10 < 6 }, { label: 'likely', correct: i % 10 < 5 });
  const fitted = fitCalibration(graded);
  assert.ok(Math.abs(fitted.established - 0.6) < 0.03, `established → ${fitted.established}`);
  assert.ok(Math.abs(fitted.likely - 0.5) < 0.03);
  for (let i = 1; i < CERTAINTY.length; i++) assert.ok(fitted[CERTAINTY[i] as never] >= fitted[CERTAINTY[i - 1] as never], 'a stronger label never means less');
  // two outcomes barely move a label
  const few = fitCalibration([
    { label: 'established', correct: false },
    { label: 'established', correct: false },
  ]);
  assert.ok(few.established > 0.6 && few.established < PRIOR_CALIBRATION.established);
  // a label nobody used keeps its prior, unless order forces it
  assert.equal(fitCalibration([]).open, PRIOR_CALIBRATION.open);
  assert.equal(labelFor(0.97), 'established');
  assert.equal(labelFor(0.5), 'open');
});

const support = (root: string, p: number, side: Support['side'] = 'for'): Support => ({ root, p, side });

test('a statement repeated by the same root moves nothing, and order does not matter', () => {
  const random = seeded(7);
  for (let n = 0; n < 300; n++) {
    const supports: Support[] = Array.from({ length: 1 + Math.floor(random() * 5) }, (_x, i) => support(`r${i}`, 0.5 + random() * 0.49, random() < 0.7 ? 'for' : 'against'));
    const once = pool(supports).p;
    const echoed = pool([...supports, ...supports, ...supports.map((s) => ({ ...s }))]).p;
    assert.ok(Math.abs(once - echoed) < 1e-12, 'an echo is not a second witness');
    assert.ok(Math.abs(once - pool([...supports].reverse()).p) < 1e-12, 'the order of the statements does not matter');
    // counting every statement is exactly what lets an echo raise the belief
    if (supports.every((s) => s.side === 'for')) assert.ok(pool([...supports, ...supports], { ...DEFAULT_POOLING, mode: 'naive' }).p >= once);
  }
});

test('more independent roots raise a belief, by less than they would if fully independent', () => {
  const one = pool([support('a', 0.8)]).p;
  const two = pool([support('a', 0.8), support('b', 0.8)]).p;
  const three = pool([support('a', 0.8), support('b', 0.8), support('c', 0.8)]).p;
  const independent = pool([support('a', 0.8), support('b', 0.8)], { ...DEFAULT_POOLING, mode: 'per_root' }).p;
  assert.ok(Math.abs(one - 0.8) < 1e-9, 'one statement is believed as it stands');
  assert.ok(two > one && three > two);
  assert.ok(two < independent, 'the discount holds a second root to less than a full vote');
  assert.ok(Math.abs(pool([support('a', 0.5)]).p - 0.5) < 1e-9, 'a statement at the prior adds nothing');
  assert.ok(Math.abs(pool([]).p - 0.5) < 1e-9);
});

test('statements on both sides cancel, and strong ones on both sides are kept as a conflict', () => {
  const even = pool([support('a', 0.9), support('b', 0.9, 'against')]);
  assert.ok(Math.abs(even.p - 0.5) < 1e-9);
  assert.equal(even.conflict, true);
  assert.deepEqual(even.roots, { for: 1, against: 1 });
  const lopsided = pool([support('a', 0.9), support('b', 0.55, 'against')]);
  assert.ok(lopsided.p > 0.8);
  assert.equal(lopsided.conflict, false);
});

test('the discount is fitted from graded claims: independent sources keep their full vote, sources that err together lose it', () => {
  const random = seeded(3);
  const make = (shared: number) =>
    Array.from({ length: 1500 }, () => {
      const truth = random() < 0.5;
      const common = random() < 0.75 ? truth : !truth;
      const supports = Array.from({ length: 4 }, (_x, i) => support(`r${i}`, 0.75, (random() < shared ? common : random() < 0.75 ? truth : !truth) ? 'for' : 'against'));
      return { supports, correct: truth };
    });
  assert.equal(fitDiscount(make(0)), 1);
  assert.ok(fitDiscount(make(0.8)) <= 0.35);
  assert.equal(fitDiscount([]), DEFAULT_POOLING.discount);
});

test('whatever the statements, a pooled belief is a probability strictly inside (0, 1)', () => {
  const random = seeded(19);
  for (let n = 0; n < 500; n++) {
    const supports = Array.from({ length: Math.floor(random() * 30) }, (_x, i) => support(`r${i % 7}`, random(), random() < 0.5 ? 'for' : 'against'));
    for (const mode of ['naive', 'per_root', 'discounted'] as const) {
      const p = pool(supports, { ...DEFAULT_POOLING, mode }).p;
      assert.ok(p > 0 && p < 1 && Number.isFinite(p));
    }
  }
});

test("what the roots of one kind of source add together stops at that kind's ceiling; a pool with no tiers is as before", () => {
  const six = Array.from({ length: 6 }, (_x, i) => ({ root: `r${i}`, p: 0.75, side: 'for' as const, tier: { name: 'model', ceiling: 0.75 } }));
  assert.equal(pool(six).p, 0.75);
  assert.ok(pool(six.map(({ root, p, side }) => ({ root, p, side }))).p > 0.95, 'unbounded without a tier');
  // against one record they are worth what one of them is
  const record = { root: 'record', p: 0.97, side: 'for' as const, tier: { name: 'record', ceiling: 0.99 } };
  const against = six.map((s) => ({ ...s, side: 'against' as const }));
  assert.equal(pool([record, ...against]).p, pool([record, ...against.slice(0, 1)]).p);
  assert.ok(pool([record, ...against]).p > 0.9);
  // two kinds add, each up to its own ceiling
  assert.ok(pool([record, ...six]).p > pool([record]).p);
});
