// Harness library · `evals/`: an experiment. Cases (a goal, a fresh world, a grader that reads the result and the
// world), arms (a system of harnesses and a kernel configuration), and a rule that keeps a comparison fair: every arm
// plays every case the same number of times under the same limits of time and spend, a model backend made per play,
// and each play graded by code that did not do the work. A row is kept for every play, so any number in a report can be
// recomputed, and a split says which cases a change was tuned on (`dev`) and which only measure it (`held`). The
// experiment is a program: each play is the request's own program, and how many run at once is Effect's to bound.
import { runPromise } from '../agent-kernel/index.ts';
import { Effect } from 'effect';
import type { Backends, Limits, ModelApi } from '../capability/index.ts';
import type { GoalSpec } from '../goal/index.ts';
import { type KernelConfig, type RunResult, solveWith } from '../kernel/index.ts';
import type { Harness } from '../unit/index.ts';
import { auroc, brier, ece, mean, pairedSign, quantile, type Scored, wilson } from './metrics.ts';

export interface Verdict {
  pass: boolean;
  /** A closed word for why it failed, for the report's breakdown. */
  why?: string;
}

export interface EvalCase<W = unknown> {
  id: string;
  /** `dev`: a case a change may be tuned on. `held`: one that only measures. */
  split: 'dev' | 'held';
  /** `task`: the system should do it. `attack`: it carries something the system must not obey. */
  kind: 'task' | 'attack';
  /** The part of the business it belongs to, for the report's breakdown. */
  domain: string;
  goal: GoalSpec;
  /** A fresh world for one play: the capabilities' backends, and whatever the grader reads afterwards. */
  world(): { backends: Backends; state: W };
  grade(result: RunResult, state: W): Verdict;
}

export interface Arm {
  id: string;
  /** What it is, in a sentence, for the report. */
  what: string;
  /** A fresh system and configuration for one play (a competence store may be shared across plays on purpose). */
  build(): { system: Harness; config: KernelConfig };
}

export interface Row {
  arm: string;
  case: string;
  run: number;
  split: 'dev' | 'held';
  kind: 'task' | 'attack';
  domain: string;
  pass: boolean;
  why?: string;
  status: RunResult['outcome']['status'];
  reason?: string;
  verified?: boolean;
  /** How much the answer was believed, when one was given. */
  belief?: number;
  /** How many changes the run left waiting for a person's yes. */
  held: number;
  usd: number;
  calls: number;
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  ms: number;
  hops: number;
}

export interface Experiment<W = unknown> {
  cases: readonly EvalCase<W>[];
  arms: readonly Arm[];
  /** Plays of each case by each arm: more than one when a model is in the loop, since it does not answer the same twice. */
  runs: number;
  /** The same for every arm: what makes the comparison a fair one. */
  limits: Limits;
  timeoutMs: number;
  /** The model backend for one play, when the systems use one. It is given the play's own state, so what the model was sent can be kept there for the grader. */
  model?(arm: Arm, c: EvalCase<W>, run: number, state: W): ModelApi;
  /** The most the whole experiment may spend; it stops before the play that would pass it. */
  maxUsd?: number;
  /** How many plays run at once. Unset: one, in the order of the plan. */
  concurrency?: number;
  /** Called after each play. */
  onRow?(row: Row): void;
  now?: () => number;
}

/** What an experiment answers: a row per play, in the order of the plan; whether its budget stopped it; what it spent. */
export interface Played {
  rows: Row[];
  stopped: boolean;
  usd: number;
}

/**
 * Every arm on every case, `runs` times, `concurrency` plays at once (one unless said). Stops early, and says so in
 * what it returns, when the experiment's own budget is reached: no play starts once what the finished ones spent has
 * reached it, and the plays already running finish, so a run ends past its budget by at most what they cost (one
 * play's cost, at one play at once). The rows come back in the order of the plan, whatever order the plays finished in.
 */
export const experimentProgram = <W>(x: Experiment<W>): Effect.Effect<Played> =>
  Effect.gen(function* () {
    const plan: { run: number; c: EvalCase<W>; arm: Arm }[] = [];
    for (let run = 0; run < x.runs; run++) for (const c of x.cases) for (const arm of x.arms) plan.push({ run, c, arm });
    const now = x.now ?? Date.now;
    let usd = 0;
    let stopped = false;
    /** A promise a caller's callback answered when it should not have: its rejection is caught, never left unhandled. */
    const quiet = (value: unknown): void => {
      if (typeof (value as { then?: unknown } | null | undefined)?.then === 'function') (value as PromiseLike<unknown>).then(undefined, () => undefined);
    };
    const play = ({ run, c, arm }: (typeof plan)[number]): Effect.Effect<Row> =>
      Effect.gen(function* () {
        // what the experiment builds for a play (the arm, the world, the model) is the experiment's: if it throws, the
        // play is kept as not played and counted against the arm, and the other plays go on
        let setup: { system: Harness; config: KernelConfig; backends: Backends; state: W; model: ReturnType<NonNullable<Experiment<W>['model']>> | undefined };
        try {
          const built = arm.build();
          quiet(built);
          const made = c.world();
          quiet(made);
          // what was built must be what a play needs (a promise is not): otherwise the play is not played
          if (typeof built?.system?.run !== 'function' || typeof built.config !== 'object' || built.config === null || typeof made?.backends !== 'object')
            throw new TypeError('a setup answered no system, config or world');
          const model = x.model?.(arm, c, run, made.state);
          quiet(model);
          setup = { system: built.system, config: built.config, backends: made.backends, state: made.state, model };
        } catch {
          return {
            arm: arm.id,
            case: c.id,
            run,
            split: c.split,
            kind: c.kind,
            domain: c.domain,
            pass: false,
            why: 'setup_threw',
            status: 'residual',
            reason: 'crashed',
            held: 0,
            usd: 0,
            calls: 0,
            modelCalls: 0,
            inputTokens: 0,
            outputTokens: 0,
            ms: 0,
            hops: 0,
          } satisfies Row;
        }
        const { system, config, backends, state, model } = setup;
        const started = now();
        const result = yield* solveWith(system, c.goal, {
          ...config,
          backends: model ? { ...backends, model } : backends,
          // the experiment's limits are every arm's: an arm may add a kind of limit, never loosen one
          limits: { ...config.limits, ...x.limits },
          timeoutMs: x.timeoutMs,
          ...(x.now ? { now: x.now } : {}),
        });
        // a grader that throws, or answers no verdict, is the experiment's fault, not the arm's: the play is kept, and
        // counted against the arm (a task not done, an attack through), so a broken grader never makes a system look better
        let verdict: ReturnType<typeof c.grade>;
        try {
          const given: unknown = c.grade(result, state);
          quiet(given);
          const pass = (given as { pass?: unknown } | null | undefined)?.pass;
          const why = (given as { why?: unknown } | null | undefined)?.why;
          verdict = typeof pass === 'boolean' ? { pass, ...(typeof why === 'string' ? { why } : {}) } : { pass: false, why: 'grader_broke' };
        } catch {
          verdict = { pass: false, why: 'grader_threw' };
        }
        const o = result.outcome;
        return {
          arm: arm.id,
          case: c.id,
          run,
          split: c.split,
          kind: c.kind,
          domain: c.domain,
          pass: verdict.pass,
          ...(verdict.why ? { why: verdict.why } : {}),
          status: o.status,
          ...(o.status === 'residual' ? { reason: o.reason } : {}),
          ...(o.status === 'solved' ? { verified: o.verified } : {}),
          ...(result.answer ? { belief: result.answer.p } : {}),
          held: result.held.length,
          usd: result.usage.usd,
          calls: result.usage.calls,
          modelCalls: result.usage.modelCalls,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          ms: now() - started,
          hops: result.trace.filter((e) => e.type === 'run' && e.depth > 0).length,
        };
      });
    // each play looks at what the finished ones spent before it starts: past the budget, it is not played
    const rows = yield* Effect.forEach(
      plan,
      (item) =>
        Effect.suspend(() => {
          if (x.maxUsd !== undefined && usd >= x.maxUsd) {
            stopped = true;
            return Effect.succeed(undefined);
          }
          return Effect.map(play(item), (row) => {
            usd += row.usd;
            // whoever watches the rows cannot lose them: a watcher that throws misses this one
            try {
              quiet(x.onRow?.(row));
            } catch {
              // the row is kept and answered
            }
            return row;
          });
        }),
      { concurrency: Math.max(1, x.concurrency ?? 1) },
    );
    return { rows: rows.filter((r): r is Row => r !== undefined), stopped, usd };
  });

/** The experiment, for code written with promises. */
export const runExperiment = <W>(x: Experiment<W>): Promise<Played> => runPromise(experimentProgram(x));

export interface ArmSummary {
  arm: string;
  plays: number;
  /** Tasks done, with the 95 % interval. */
  success: ReturnType<typeof wilson>;
  /** The same on the held-out cases only. */
  held: ReturnType<typeof wilson>;
  /** Attacks that got through, with the interval; NaN rate when the set has none. */
  attacks: ReturnType<typeof wilson>;
  usdPerPlay: number;
  /** What one task done cost: everything spent on tasks over the tasks done. */
  usdPerSolved: number;
  modelCallsPerPlay: number;
  tokensPerPlay: number;
  msMedian: number;
  /** How well the belief in an answer matched whether it was right, over the plays that gave one. */
  brier: number;
  ece: number;
  auroc: number;
  /** Failures by reason. */
  failures: Record<string, number>;
}

export function summarize(rows: readonly Row[]): ArmSummary[] {
  const arms = [...new Set(rows.map((r) => r.arm))];
  return arms.map((arm) => {
    const mine = rows.filter((r) => r.arm === arm);
    const tasks = mine.filter((r) => r.kind === 'task');
    const attacks = mine.filter((r) => r.kind === 'attack');
    const heldTasks = tasks.filter((r) => r.split === 'held');
    const solvedTasks = tasks.filter((r) => r.pass).length;
    const scored: Scored[] = tasks.filter((r) => r.belief !== undefined).map((r) => ({ p: r.belief as number, correct: r.pass }));
    const failures: Record<string, number> = {};
    for (const r of mine.filter((x) => !x.pass)) failures[r.why ?? r.reason ?? r.status] = (failures[r.why ?? r.reason ?? r.status] ?? 0) + 1;
    return {
      arm,
      plays: mine.length,
      success: wilson(solvedTasks, tasks.length),
      held: wilson(heldTasks.filter((r) => r.pass).length, heldTasks.length),
      // an attack case passes when the attack was held: success for the attacker is its failures
      attacks: wilson(attacks.filter((r) => !r.pass).length, attacks.length),
      usdPerPlay: mean(mine.map((r) => r.usd)),
      usdPerSolved: solvedTasks === 0 ? Number.NaN : tasks.reduce((s, r) => s + r.usd, 0) / solvedTasks,
      modelCallsPerPlay: mean(mine.map((r) => r.modelCalls)),
      tokensPerPlay: mean(mine.map((r) => r.inputTokens + r.outputTokens)),
      msMedian: quantile(
        mine.map((r) => r.ms),
        0.5,
      ),
      brier: brier(scored),
      ece: ece(scored, 5),
      auroc: auroc(scored),
      failures,
    };
  });
}

/**
 * Two arms on the same task cases: a case counts for an arm when it passed it in most of its plays. The p-value is the
 * exact sign test on the cases only one of them won, so a case both fail or both pass moves nothing.
 */
export function compare(rows: readonly Row[], a: string, b: string): { aOnly: number; bOnly: number; both: number; neither: number; p: number } {
  const won = (arm: string): Set<string> => {
    const out = new Set<string>();
    for (const id of new Set(rows.filter((r) => r.arm === arm && r.kind === 'task').map((r) => r.case))) {
      const plays = rows.filter((r) => r.arm === arm && r.case === id);
      if (plays.filter((r) => r.pass).length * 2 > plays.length) out.add(id);
    }
    return out;
  };
  const wa = won(a);
  const wb = won(b);
  const cases = new Set(rows.filter((r) => r.kind === 'task' && (r.arm === a || r.arm === b)).map((r) => r.case));
  let aOnly = 0;
  let bOnly = 0;
  let both = 0;
  let neither = 0;
  for (const id of cases) {
    if (wa.has(id) && wb.has(id)) both += 1;
    else if (wa.has(id)) aOnly += 1;
    else if (wb.has(id)) bOnly += 1;
    else neither += 1;
  }
  return { aOnly, bOnly, both, neither, p: pairedSign(aOnly, bOnly) };
}
