// Harness library · `kernel/`: one request, from its goal to its result. The program asks the context for what a run
// needs (the agent kernel's clock, log, budget and stop, and the capabilities' backends) and answers a value that never
// fails: the outcome, the world view, the answer if one is believed, what it cost and by whom, the log to resume from
// and the trace. `solve` runs it for code written with promises. A run that stopped for a person's endorsement is
// resumed with the endorsement: the held changes are performed, and the system runs again only if the goal's own test
// still says no. The whole request is one program (`driveProgram`): no promise sits between the request and a backend's
// call, so a run inside an agent's turn is interrupted with the turn.
import { Budget, Clock, Halted, kernelLayer, Log, type LogFn, runPromise } from '../agent-kernel/index.ts';
import { Cause, Context, Effect, Layer } from 'effect';
import type { EffectId, HarnessId, IdKind, Json } from '../base/index.ts';
import { ids } from '../base/index.ts';
import { type Backends, type EffectEvent, type Intent, type Limits, meter, readEffects, type Usage } from '../capability/index.ts';
import { ANSWER, answerSubject, type Goal, type GoalSpec, openGoal, type Outcome } from '../goal/index.ts';
import type { Policy } from '../policy/index.ts';
import { type Competence, competence, declarationErrors, pinOf, taxonomyErrors, unpinned } from '../topology/index.ts';
import { everyHarness, type Harness, twins } from '../unit/index.ts';
import { type AnyEvent, type CheckRegistry, DEFAULT_VIEW_POLICY, holds, type ViewPolicy, type WorldView } from '../world/index.ts';
import { type DeniedEvent, runLog, type TraceEvent } from './log.ts';
import { machine } from './machine.ts';
import type { RunState, Services } from './state.ts';
import { denialOf, settle } from './verdicts.ts';

/** The capabilities' backends, as a service of the run's context: a test, an eval and production each give their own layer. */
export class Capabilities extends Context.Service<Capabilities, Backends>()('harness/Capabilities') {}

export interface KernelConfig {
  policy: Policy;
  view?: ViewPolicy;
  /** A deployment's own conditions, by the name a `custom` check gives. */
  checks?: CheckRegistry;
  /** What the run may spend besides its time. */
  limits?: Limits;
  /** What each harness has shown: kept across runs by whoever calls, updated in place. */
  competence?: Competence;
  /** The digests of the declarations a person approved: a harness that no longer matches its pin does not run. */
  pins?: Readonly<Record<HarnessId, string>>;
  random?: () => number;
  maxDepth?: number;
  /** The most runs of any harness one request may take. Unset: 100. */
  maxRuns?: number;
}

export interface RunResult {
  outcome: Outcome;
  /** The request's own goal. */
  goal: Goal;
  view: WorldView;
  /** The answer the view believes for the request, when a harness wrote one. */
  answer?: { value: Json; p: number; conflict: boolean };
  /** The changes waiting for a person's yes. */
  held: readonly Intent[];
  usage: Usage;
  byHarness: Readonly<Record<HarnessId, Usage>>;
  /** The world as lines: what a later run resumes from. */
  log: readonly AnyEvent[];
  trace: readonly TraceEvent[];
  ids: Readonly<Record<IdKind, number>>;
}

/** What a resumed run starts from: the earlier result and the endorsements given since. */
export interface Resume {
  from: Pick<RunResult, 'goal' | 'log' | 'ids'>;
  endorsed: readonly { id: EffectId; by: string }[];
}

/** What is wrong with a system on its policy's map, in words; none when it is sound. Run it when composing, not per request. */
export function systemErrors(system: Harness, policy: Policy): string[] {
  const all = everyHarness(system);
  const errors = taxonomyErrors(policy.taxonomy);
  for (const h of all) errors.push(...declarationErrors(h.declares, policy.taxonomy));
  for (const id of twins(system)) errors.push(`two harnesses are named «${id}»`);
  return errors;
}

/** The digest of every declaration of a system: what a person reads once and a deployment pins. */
export async function pinsOf(system: Harness): Promise<Record<HarnessId, string>> {
  const out: Record<HarnessId, string> = {};
  for (const h of everyHarness(system)) out[h.declares.id] = await pinOf(h.declares);
  return out;
}

/** One request, with plain services. Never fails: whatever goes wrong inside is an outcome. */
export const driveProgram = (given: Services, system: Harness, spec: GoalSpec, config: KernelConfig, resume?: Resume): Effect.Effect<RunResult> =>
  Effect.suspend(() => {
    // a log that throws loses its line, never the request
    const svc: Services = {
      ...given,
      log: (...line) => {
        try {
          given.log(...line);
        } catch {
          // nothing to do: the log is the caller's, and the run's own record is the trace
        }
      },
    };
    const counter = ids(resume?.from.ids);
    const st: RunState = { ids: counter, meter: meter(), trace: [], goals: new Map(), defs: new Map(), seen: new Set(), runs: 0, denied: [], deniedSeq: 0, path: [], making: new Set() };
    const log = runLog(resume?.from.log ?? []);
    const cfg = {
      policy: config.policy,
      view: config.view ?? DEFAULT_VIEW_POLICY,
      checks: config.checks ?? {},
      limits: config.limits ?? {},
      competence: config.competence ?? competence(),
      random: config.random ?? Math.random,
      maxDepth: config.maxDepth ?? 12,
      maxRuns: config.maxRuns ?? 100,
    };
    const m = machine(svc, cfg, st);
    const goal = resume?.from.goal ?? openGoal(spec, counter.next('g'));
    st.goals.set(goal.id, goal);
    for (const h of everyHarness(system)) for (const def of Object.values(h.uses)) st.defs.set(def.name, def);
    if (!resume)
      st.trace.push({ type: 'opened', goal: goal.id, root: goal.root, hops: 0, taint: goal.taint, ...(goal.region ? { region: `${goal.region.skill}@${goal.region.domain}` } : {}), at: svc.now() });

    const result = (outcome: Outcome): RunResult => {
      const view = m.viewOf(log);
      const answer = view.belief(answerSubject(goal), ANSWER);
      const effects = readEffects(log.all());
      return {
        outcome,
        goal,
        view,
        ...(answer ? { answer: { value: answer.value, p: answer.p, conflict: answer.conflict } } : {}),
        held: [...effects.held].map((id) => effects.intents.get(id)).filter((i): i is Intent => i !== undefined),
        usage: st.meter.total(),
        byHarness: st.meter.byHarness(),
        // copies: whatever a harness left running cannot change a result once it is answered
        log: [...log.all()],
        trace: [...st.trace],
        ids: counter.snapshot(),
      };
    };

    /**
     * How a leg of the request ends. What it was denied and still is goes into the log, so the next leg starts from it;
     * and the outcome is read against everything the request was denied, in this leg or an earlier one: a person's yes
     * to one change does not make a request solved in which another was refused.
     */
    const finish = (outcome: Outcome): RunResult => {
      log.append(...st.denied.map((d): DeniedEvent => ({ type: 'denied', what: d.what, goal: d.goal, ...(d.region ? { region: d.region } : {}), at: svc.now() })));
      st.denied = [];
      // A request does not end solved while a change it proposed still waits for a person (a part that held one and a
      // composite that went on, or a yes to another change): it waits with it.
      const waiting = [...readEffects(log.all()).held];
      const open: Outcome =
        outcome.status === 'solved' && waiting.length > 0
          ? { status: 'suspended', awaiting: { kind: 'endorsement', what: `${waiting.length} proposed change${waiting.length === 1 ? ' needs' : 's need'} a person's yes`, intents: waiting }, goal }
          : outcome;
      return result(settle(open, goal, denialOf(log.all())));
    };

    const request = Effect.gen(function* () {
      // a pin, a transition and a competence count are by id: a system where two harnesses share one does not run
      if (twins(system).length > 0) {
        svc.log('warn', 'harness.twins', { ids: twins(system).length });
        return result({ status: 'residual', reason: 'not_authorized', goal, note: 'two harnesses share an id' });
      }
      if (config.pins) {
        const pins = config.pins;
        const changed = yield* Effect.promise(() =>
          unpinned(
            everyHarness(system).map((h) => h.declares),
            pins,
          ),
        );
        if (changed.length > 0) {
          svc.log('warn', 'harness.unpinned', { harnesses: changed.length });
          return result({ status: 'residual', reason: 'not_authorized', goal, note: `unpinned: ${changed.join(', ')}` });
        }
      }
      if (resume) {
        // a person's yes, recorded, then the changes it covers performed once. A yes counts only for a change that is
        // waiting for one: an id nothing held is not written down, or it would perform a later change nobody was shown
        const waiting = readEffects(log.all()).held;
        const unknown = resume.endorsed.filter((e) => !waiting.has(e.id)).length;
        if (unknown > 0) svc.log('warn', 'harness.endorsement_unknown', { endorsements: unknown });
        for (const e of resume.endorsed) {
          if (!waiting.has(e.id)) continue;
          const yes: EffectEvent = { type: 'endorsed', id: e.id, by: e.by, at: svc.now() };
          log.append(yes);
        }
        const effects = readEffects(log.all());
        for (const id of effects.held) {
          const intent = effects.intents.get(id);
          if (intent && effects.endorsed.has(id)) yield* m.carryOut(intent, log);
        }
        if (goal.done && holds(goal.done, m.viewOf(log), cfg.checks)) return finish({ status: 'solved', verified: true });
      }
      const ran = yield* m.run(system, goal, {}, 0, log);
      return finish(ran.outcome);
    });
    // whatever goes wrong in the kernel itself is a crash of this request, never a failure of whoever asked
    return Effect.catchCause(request, (cause) =>
      Effect.sync(() => {
        svc.log('error', 'harness.kernel_failed', {}, Cause.squash(cause));
        const crashed: Outcome = { status: 'residual', reason: 'crashed', goal };
        try {
          return result(crashed);
        } catch {
          // what broke the kernel may break reading the log too: the answer is then the outcome, the log and the trace,
          // with nothing believed
          return {
            outcome: crashed,
            goal,
            view: m.viewOf(runLog([])),
            held: [],
            usage: st.meter.total(),
            byHarness: st.meter.byHarness(),
            log: [...log.all()],
            trace: [...st.trace],
            ids: counter.snapshot(),
          };
        }
      }),
    );
  });

/** One request as a program on the agent kernel's services and the capabilities' backends. */
export const solveProgram = (system: Harness, spec: GoalSpec, config: KernelConfig, resume?: Resume): Effect.Effect<RunResult, never, Log | Budget | Capabilities> =>
  Effect.gen(function* () {
    const clock = yield* Clock;
    const log = yield* Log;
    const budget = yield* Budget;
    const halted = yield* Halted;
    const backends = yield* Capabilities;
    return yield* driveProgram({ now: clock.now, log, deadline: budget.deadline, backends, halted }, system, spec, config, resume);
  });

/** What `solve` takes besides the kernel's configuration: the backends and, when not the defaults, a log, a clock and a time budget. */
export interface SolveDeps extends KernelConfig {
  backends: Backends;
  log?: LogFn;
  now?: () => number;
  /** How long the run may take, in ms. Default 60 s. */
  timeoutMs?: number;
  halted?: () => boolean;
}

const layerOf = (deps: SolveDeps): Layer.Layer<Log | Budget | Capabilities> => {
  const now = deps.now ?? Date.now;
  return Layer.mergeAll(
    kernelLayer({ log: deps.log ?? (() => {}), deadline: now() + (deps.timeoutMs ?? 60_000), ...(deps.now ? { now: deps.now } : {}), ...(deps.halted ? { halted: deps.halted } : {}) }),
    Layer.succeed(Capabilities, deps.backends),
  );
};

/** One request as a program that needs nothing more: its services built from `deps`. What an experiment plays. */
export const solveWith = (system: Harness, spec: GoalSpec, deps: SolveDeps, resume?: Resume): Effect.Effect<RunResult> => Effect.provide(solveProgram(system, spec, deps, resume), layerOf(deps));

/** One request, for code written with promises. */
export const solve = (system: Harness, spec: GoalSpec, deps: SolveDeps): Promise<RunResult> => runPromise(solveWith(system, spec, deps));

/**
 * A suspended request, taken up again with the endorsements a person gave. The limits are each run's: a run taken up
 * after a person's yes counts from zero, as a turn of a conversation does, so the change they agreed to is not refused
 * for what the first run spent. `usage` is this run's alone; whoever bounds a whole request adds the two.
 */
export const resumeWith = (system: Harness, previous: Pick<RunResult, 'goal' | 'log' | 'ids'>, endorsed: readonly { id: EffectId; by: string }[], deps: SolveDeps): Promise<RunResult> => {
  const spec: GoalSpec = { text: previous.goal.text, from: previous.goal.taint, grant: previous.goal.grant };
  return runPromise(solveWith(system, spec, deps, { from: previous, endorsed }));
};
