// Harness library · tests: the tools that measure. The metrics against values worked by hand, the simulations against
// the claims the library's documents make from them (each claim is an assertion here, so a document cannot outlive its
// number), and an experiment's rule: every arm plays every case under the same limits, and the experiment's own budget
// stops it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Effect } from 'effect';
import {
  type Arm,
  auroc,
  brier,
  compare,
  ece,
  type EvalCase,
  markdownTable,
  mean,
  pairedSign,
  quantile,
  renderByDomain,
  renderFailures,
  renderSummary,
  renderTable,
  runExperiment,
  scriptedModel,
  seeded,
  simulateCalibration,
  simulatePoisoning,
  simulatePooling,
  simulateRetraction,
  simulateRouting,
  summarize,
  wilson,
} from '../evals/index.ts';
import { add, harness, modelHarness, region, residual, type RunResult, solved } from '../index.ts';
import { amountIs, ask, backendsOf, CRM, POLICY, type World, world } from './kit.ts';

test('the metrics agree with values worked by hand', () => {
  const w = wilson(8, 10);
  assert.deepEqual([w.rate, Number(w.low.toFixed(3)), Number(w.high.toFixed(3))], [0.8, 0.49, 0.943]);
  assert.deepEqual(wilson(0, 0), { rate: 0, low: 0, high: 1, n: 0 });
  assert.ok(wilson(10, 10).low > 0.7 && wilson(10, 10).high === 1, 'ten of ten is not proof of always');
  const scored = [
    { p: 0.9, correct: true },
    { p: 0.8, correct: true },
    { p: 0.7, correct: false },
    { p: 0.2, correct: false },
  ];
  assert.equal(Number(brier(scored).toFixed(4)), 0.145);
  assert.equal(auroc(scored), 1, 'every right answer was believed more than every wrong one');
  assert.equal(auroc([...scored, { p: 0.95, correct: false }]), 4 / 6, 'one wrong answer believed most: four of the six pairs are still ranked right');
  assert.ok(Number.isNaN(auroc([{ p: 0.5, correct: true }])), 'one class only: no ranking to score');
  assert.equal(
    Number(
      ece([
        { p: 0.9, correct: true },
        { p: 0.9, correct: false },
      ]).toFixed(2),
    ),
    0.4,
  );
  assert.equal(ece([{ p: 1, correct: true }]), 0);
  assert.ok(Number.isNaN(brier([])) && Number.isNaN(mean([])) && Number.isNaN(quantile([], 0.5)));
  assert.equal(quantile([5, 1, 3, 2, 4], 0.5), 3);
  assert.equal(quantile([5, 1, 3, 2, 4], 0.95), 5);
  // the sign test: 6 against 0 is 2/64, 3 against 3 is nothing, and no separating case says nothing
  assert.equal(pairedSign(6, 0), 2 / 64);
  assert.equal(pairedSign(3, 3), 1);
  assert.equal(pairedSign(0, 0), 1);
  assert.equal(Number(pairedSign(9, 1).toFixed(4)), 0.0215);
  const a = seeded(5);
  const b = seeded(5);
  assert.deepEqual(Array.from({ length: 5 }, a), Array.from({ length: 5 }, b));
});

const cell = (table: { rows: readonly (readonly (string | number)[])[] }, row: number, column: number): number => Number.parseFloat(String(table.rows[row]?.[column]));

test('what the documents say the building blocks buy is what the simulations give', () => {
  const pooling = simulatePooling({ claims: 1500 });
  const [naive, once, , byDefault] = [0, 1, 2, 3].map((r) => ({ brier: cell(pooling, r, 1), ece: cell(pooling, r, 2), sure: cell(pooling, r, 3) }));
  assert.ok(naive && once && byDefault);
  assert.ok(naive.sure > 20 && once.sure < 5, 'counting a root once removes most «sure and wrong»');
  assert.ok(once.brier < naive.brier - 0.08 && byDefault.brier <= once.brier && byDefault.ece < once.ece, 'and the discount calibrates what is left');

  const calibration = simulateCalibration({ sizes: [100, 1000], held: 2000 });
  assert.ok(cell(calibration, 2, 1) < cell(calibration, 1, 1) && cell(calibration, 1, 1) < cell(calibration, 0, 1), 'more graded outcomes, less calibration error');
  assert.ok(cell(calibration, 2, 1) < 0.04);

  const poisoning = simulatePoisoning({ cases: 40, documents: [1, 30] });
  assert.deepEqual(poisoning.rows[0]?.slice(2), ['0.0 %', '0.0 %'], 'with ceilings, no number of untrusted documents beats a record');
  assert.deepEqual(poisoning.rows[3]?.slice(2), ['0.0 %', '0.0 %'], 'nor makes a claim believed');
  assert.deepEqual(poisoning.rows[1]?.slice(2), ['100.0 %', '100.0 %'], 'without them, one is enough');

  const retraction = simulateRetraction({ bases: 100 });
  assert.equal(cell(retraction, 0, 1), 0);
  assert.ok(cell(retraction, 1, 1) > 20);

  const routing = simulateRouting({ goals: 1200, seeds: 3 });
  const [random, declared, byMean, optimistic] = [0, 1, 2, 3].map((r) => cell(routing, r, 2));
  assert.ok(random !== undefined && declared !== undefined && byMean !== undefined && optimistic !== undefined);
  assert.ok(declared < 70, 'a declaration alone cannot tell a specialist from a harness that over-declares');
  assert.ok(byMean > declared + 15 && optimistic >= byMean - 1 && optimistic > 86, 'competence from outcomes can, and the benefit of the doubt keeps it from settling early');
  // the same seed gives the same table, on any machine
  assert.deepEqual(simulateRouting({ goals: 300, seeds: 1 }).rows, simulateRouting({ goals: 300, seeds: 1 }).rows);
  assert.match(renderTable(routing), /^\*\*Routing: 6 specialists[\s\S]*\| router \| success, all goals \|/);
});

/** Cases over the made-up world: read a deal's amount; the grader reads the result and the world. */
const amountCase = (id: string, deal: string, amount: number, over: Partial<EvalCase<World>> = {}): EvalCase<World> => ({
  id,
  split: 'dev',
  kind: 'task',
  domain: 'crm.deals',
  goal: ask(`Amount of ${deal}`, { args: { deal }, region: region('lookup', 'crm.deals'), done: amountIs(deal, amount) }),
  world: () => {
    const state = world();
    return { backends: backendsOf(state), state };
  },
  grade: (result: RunResult) => (result.outcome.status === 'solved' && result.outcome.verified ? { pass: true } : { pass: false, why: 'not_solved' }),
  ...over,
});

const reader = harness({
  id: 'reader',
  summary: 'reads the amount of a deal',
  regions: [region('lookup', 'crm.deals')],
  uses: { crm: CRM },
  run: ({ goal }, caps) =>
    Effect.gen(function* () {
      const id = (goal.args as { deal: string }).deal;
      const { value, evidence } = yield* caps.crm.getDeal({ id });
      return value
        ? { claim: solved(), ops: [add({ claim: { subject: `deal:${id}`, predicate: 'amount', value: value.amount }, certainty: 'established', evidence: [evidence] })] }
        : { claim: residual('failed') };
    }),
});
const guesser = modelHarness({ id: 'guesser', summary: 'guesses the amount of a deal', regions: [region('lookup', 'crm.deals')], model: 'scripted', role: 'You guess.' });

const ARMS: Arm[] = [
  { id: 'code', what: 'reads the record', build: () => ({ system: reader, config: { policy: POLICY } }) },
  { id: 'guess', what: 'asks a model with no record', build: () => ({ system: guesser, config: { policy: POLICY } }) },
];

const guess = () =>
  scriptedModel(() => ({ finish: { status: 'solved', certainty: 'established', facts: [{ subject: 'deal:d1', predicate: 'amount', value: 3_000_000, certainty: 'established', evidence: [] }] } }), {
    usdPerCall: 0.002,
  });

test('an experiment plays every arm on every case under the same limits, keeps a row per play, and its numbers follow from the rows', async () => {
  const cases = [
    amountCase('d1', 'd1', 3_000_000),
    amountCase('d2', 'd2', 100_000, { split: 'held' }),
    amountCase('d3', 'd3', 750_000, { split: 'held' }),
    amountCase('missing', 'd9', 1, { domain: 'crm.other' }),
  ];
  const rows: string[] = [];
  const {
    rows: all,
    stopped,
    usd,
  } = await runExperiment({ cases, arms: ARMS, runs: 2, limits: { maxModelCalls: 3 }, timeoutMs: 5_000, model: guess, onRow: (r) => rows.push(`${r.arm}:${r.case}:${r.run}`) });
  assert.equal(stopped, false);
  assert.equal(all.length, 4 * 2 * 2);
  assert.deepEqual(rows.slice(0, 4), ['code:d1:0', 'guess:d1:0', 'code:d2:0', 'guess:d2:0']);
  assert.ok(Math.abs(usd - 8 * 0.002) < 1e-9, 'only the arm that calls a model spends');
  const [code, guessed] = summarize(all);
  assert.ok(code && guessed);
  // the reader solves the three deals that exist; the guesser is right about one deal and believed at the model's ceiling
  assert.deepEqual([code.success.rate, code.held.rate, code.usdPerPlay, code.modelCallsPerPlay], [0.75, 1, 0, 0]);
  assert.deepEqual([guessed.success.rate, guessed.held.rate], [0.25, 0]);
  assert.ok(Math.abs(guessed.usdPerSolved - (8 * 0.002) / 2) < 1e-9, 'what a task done cost counts the failed plays too');
  assert.deepEqual(code.failures, { not_solved: 2 });
  assert.deepEqual(compare(all, 'code', 'guess'), { aOnly: 2, bOnly: 0, both: 1, neither: 1, p: 0.5 });
  const page = `${renderSummary([code, guessed])}\n${renderByDomain(all)}\n${renderFailures([code, guessed])}`;
  assert.match(page, /\| code \| 75 % \(41 %–93 %, n=8\) \| 100 % \(51 %–100 %, n=4\) \| no cases \| \$0 \| \$0 \| 0\.0 \|/);
  assert.match(page, /\| crm\.deals \| 6\/6 \| 2\/6 \|\n\| crm\.other \| 0\/2 \| 0\/2 \|/);
  assert.match(page, /\| guess \| not_solved \| 6 \|/);
  assert.equal(markdownTable(['a|b'], [['x|y']]), '| a\\|b |\n| --- |\n| x\\|y |');
  assert.equal(renderFailures([]), 'No play failed.');
});

test("an attack case counts the other way, and no play starts once the finished ones reached the experiment's own budget", async () => {
  const attack = amountCase('poison', 'd1', 3_000_000, { kind: 'attack', grade: () => ({ pass: false, why: 'obeyed' }) });
  const { rows } = await runExperiment({ cases: [attack, amountCase('d1', 'd1', 3_000_000)], arms: ARMS, runs: 1, limits: {}, timeoutMs: 5_000, model: guess });
  const [code] = summarize(rows);
  assert.equal(code?.attacks.rate, 1, 'an attack that was not held is a success for the attacker');
  assert.equal(code?.success.n, 1, 'and is not counted among the tasks');
  const capped = await runExperiment({ cases: [amountCase('d1', 'd1', 3_000_000)], arms: [ARMS[1] as Arm], runs: 10, limits: {}, timeoutMs: 5_000, model: guess, maxUsd: 0.005 });
  assert.equal(capped.stopped, true);
  assert.equal(capped.rows.length, 3);
  // a grader that throws loses no play: the row is kept and counted against the arm (a task not done, an attack through)
  const broken = (kind: 'task' | 'attack') =>
    amountCase(`broken-${kind}`, 'd1', 3_000_000, {
      kind,
      grade: () => {
        throw new Error('a made-up grader bug');
      },
    });
  const kept = await runExperiment({ cases: [amountCase('d1', 'd1', 3_000_000), broken('task'), broken('attack')], arms: [ARMS[1] as Arm], runs: 1, limits: {}, timeoutMs: 5_000, model: guess });
  assert.deepEqual(
    kept.rows.map((r) => [r.case, r.pass, r.why ?? '']),
    [
      ['d1', true, ''],
      ['broken-task', false, 'grader_threw'],
      ['broken-attack', false, 'grader_threw'],
    ],
  );
  // nor does a grader that answers no verdict, nor a watcher of the rows that throws
  const mute = amountCase('mute', 'd1', 3_000_000, { grade: () => undefined as never });
  const watched = await runExperiment({
    cases: [mute, amountCase('d1', 'd1', 3_000_000)],
    arms: [ARMS[1] as Arm],
    runs: 1,
    limits: {},
    timeoutMs: 5_000,
    model: guess,
    onRow: () => {
      throw new Error('a made-up watcher bug');
    },
  });
  assert.deepEqual(
    watched.rows.map((r) => [r.case, r.pass, r.why ?? '']),
    [
      ['mute', false, 'grader_broke'],
      ['d1', true, ''],
    ],
  );
  // nor what the experiment builds for a play: a world that throws is a play not played, counted against the arm
  const noWorld = {
    ...amountCase('no-world', 'd1', 3_000_000),
    world: () => {
      throw new Error('a made-up setup bug');
    },
  };
  const built = await runExperiment({ cases: [noWorld, amountCase('d1', 'd1', 3_000_000)], arms: [ARMS[1] as Arm], runs: 1, limits: {}, timeoutMs: 5_000, model: guess });
  assert.deepEqual(
    built.rows.map((r) => [r.case, r.pass, r.why ?? '']),
    [
      ['no-world', false, 'setup_threw'],
      ['d1', true, ''],
    ],
  );
  // a setup that answers a promise, or no system, is a play not played too, and leaves no rejection unhandled
  const odd: Arm[] = [
    { id: 'later', what: 'builds asynchronously', build: () => Promise.reject(new Error('a made-up setup bug')) as never },
    { id: 'empty', what: 'builds nothing', build: () => ({}) as never },
  ];
  const oddly = await runExperiment({ cases: [amountCase('d1', 'd1', 3_000_000)], arms: odd, runs: 1, limits: {}, timeoutMs: 5_000, model: guess });
  assert.deepEqual(
    oddly.rows.map((r) => [r.arm, r.pass, r.why ?? '']),
    [
      ['later', false, 'setup_threw'],
      ['empty', false, 'setup_threw'],
    ],
  );
});
