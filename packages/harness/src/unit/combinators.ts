// Harness library · `unit/`: the algebra. Five ways to make a harness out of harnesses, each itself a harness, so they
// nest: one after another on what remains (`seq`), the first that solves it (`orElse`), a try that leaves no trace
// when it fails (`attempt`), again until solved or no longer moving (`repeat`), and whichever the deployment's policy
// sends each goal to, on and on over what remains (`routed`); and a planner that names each next step for a worker
// (`planned`). A combinator holds no capability
// and writes no fact: it only asks the kernel to run its parts, so the kernel's checks apply to every part. The laws
// the tests hold them to: `seq` is associative with `pass` as its identity; `orElse(fail, h)` is `h`; a failed
// `attempt` leaves the view as it found it; `repeat` and `routed` end. Each is a program that yields its parts' runs.
import { Effect } from 'effect';
import type { HarnessId } from '../base/index.ts';
import { type Goal, goalKey, type Outcome, passOn, residual } from '../goal/index.ts';
import type { Region } from '../topology/index.ts';
import { type Harness, harness } from './harness.ts';

const regionsOf = (parts: readonly Harness[]): Region[] => {
  const seen = new Map<string, Region>();
  for (const p of parts) for (const r of p.declares.regions) seen.set(`${r.skill}@${r.domain}`, r);
  return [...seen.values()];
};

const composite = (id: HarnessId, kind: string, parts: readonly Harness[], run: Harness['run']): Harness =>
  harness({
    id,
    summary: `${kind} of ${parts.map((p) => p.declares.id).join(', ')}`,
    regions: regionsOf(parts),
    author: 'code',
    // the lowest floor of its parts: it reads nothing itself, and each part is shown its own cut
    floor: parts.some((p) => p.declares.floor === 'untrusted') ? 'untrusted' : 'model',
    understands: parts.flatMap((p) => p.declares.understands),
    parts,
    run,
  });

/** A harness that does nothing and hands the goal on: the identity of `seq`. */
export const pass = (id: HarnessId = 'pass'): Harness =>
  harness({ id, summary: 'hands the goal on unchanged', regions: [{ skill: '*', domain: '*' }], author: 'code', run: ({ goal }) => ({ claim: residual('out_of_scope', goal) }) });

/** A harness that never solves anything: the identity of `orElse`. */
export const fail = (id: HarnessId = 'fail'): Harness =>
  harness({ id, summary: 'never solves a goal', regions: [{ skill: '*', domain: '*' }], author: 'code', run: ({ goal }) => ({ claim: residual('failed', goal) }) });

/**
 * Each part on what the one before left: the first runs on the goal, the next on its residual. Solved or suspended ends
 * it. A part that declines (hands back the goal it was given as `out_of_scope`) is transparent: what the sequence
 * answers is what the last part that did something answered, which is what makes `pass` its identity on both sides.
 */
export const seq = (id: HarnessId, ...parts: Harness[]): Harness =>
  composite(id, 'sequence', parts, ({ goal }, _caps, ctx) =>
    Effect.gen(function* () {
      let current: Goal = goal;
      let last: Outcome | null = null;
      for (const part of parts) {
        const { outcome } = yield* ctx.run(part, current);
        if (outcome.status !== 'residual') return { claim: passOn(outcome) };
        const declined = outcome.reason === 'out_of_scope' && goalKey(outcome.goal) === goalKey(current);
        if (!declined || last === null) last = outcome;
        current = outcome.goal;
      }
      return { claim: last ? passOn(last) : residual('out_of_scope', goal) };
    }),
  );

/** The first part that solves the goal. A part that does not leaves nothing behind, and the next starts from the same goal. */
export const orElse = (id: HarnessId, ...parts: Harness[]): Harness =>
  composite(id, 'first of', parts, ({ goal }, _caps, ctx) =>
    Effect.gen(function* () {
      let last = null;
      for (const part of parts) {
        last = yield* ctx.run(part, goal, { atomic: true });
        if (last.outcome.status !== 'residual') return { claim: passOn(last.outcome) };
      }
      return { claim: last ? passOn(last.outcome) : residual('failed', goal) };
    }),
  );

/** One part, tried: solved or suspended stands; anything else leaves no trace and hands the goal on as it came. */
export const attempt = (id: HarnessId, part: Harness): Harness =>
  composite(id, 'attempt', [part], ({ goal }, _caps, ctx) =>
    Effect.gen(function* () {
      const r = yield* ctx.run(part, goal, { atomic: true });
      return { claim: r.outcome.status === 'residual' ? residual('out_of_scope', goal) : passOn(r.outcome) };
    }),
  );

/**
 * One part again on what it left, at most `times`, until it solves the goal, suspends, fails, or stops moving (it hands
 * back the goal it was given and the view holds nothing new).
 */
export const repeat = (id: HarnessId, part: Harness, times: number): Harness =>
  composite(id, 'repeat', [part], ({ goal }, _caps, ctx) =>
    Effect.gen(function* () {
      let current: Goal = goal;
      let last = null;
      for (let i = 0; i < Math.max(1, times); i++) {
        const before = ctx.view().facts.length;
        last = yield* ctx.run(part, current);
        if (last.outcome.status !== 'residual') return { claim: passOn(last.outcome) };
        if (last.outcome.reason !== 'partial' && last.outcome.reason !== 'out_of_scope') break;
        const still = goalKey(last.outcome.goal) === goalKey(current) && last.view.facts.length === before;
        current = last.outcome.goal;
        if (still) break;
      }
      return { claim: last ? passOn(last.outcome) : residual('failed', goal) };
    }),
  );

/**
 * A part as one stage of several: when it says «solved» it has done its share, and the goal goes on to the next stage
 * as it came. What it wrote stays. In a `seq`, every stage before the last is one of these.
 */
export const stage = (id: HarnessId, part: Harness): Harness =>
  composite(id, 'stage', [part], ({ goal }, _caps, ctx) =>
    Effect.gen(function* () {
      const r = yield* ctx.run(part, goal);
      return { claim: r.outcome.status === 'solved' ? residual('partial', goal) : passOn(r.outcome) };
    }),
  );

/** A part behind a test of the goal: when the test fails the goal is handed on untouched. */
export const when = (id: HarnessId, test: (goal: Goal) => boolean, part: Harness): Harness =>
  composite(id, 'guarded', [part], ({ goal }, _caps, ctx) =>
    Effect.gen(function* () {
      if (!test(goal)) return { claim: residual('out_of_scope', goal) };
      return { claim: passOn((yield* ctx.run(part, goal)).outcome) };
    }),
  );

/** The bounds of the request itself: reaching one ends whatever was running. */
const BOUNDS = new Set(['budget', 'hop_limit']);
/** What ends a hand-off chain: the request's bounds, and a circle. */
const ENDS = new Set([...BOUNDS, 'loop']);

/**
 * A planner and a worker: the planner looks at the goal and at what is known and names the next thing to do, the worker
 * does it, and the planner looks again, at most `times`. The planner always reads the goal it was first given, so it
 * cannot drift; a step it names is one more hop of that goal, with whatever taint the planner's run carries. A planner
 * that before any step declines the goal, may not take it or fails has answered for the whole system. It ends
 * when the planner names nothing more (it hands its goal back, or says «solved»), when the run suspends, when the
 * request's bounds end it, or when a round would repeat one already played: a step that left nothing new for the
 * planner to see (nobody took it, it failed, or what it read is not shown to the planner), or a step it already
 * named. A repeat ends the plan, not the request. What it answers then is «partial, here is the goal»: whoever comes next (a
 * harness that writes the answer) starts from what the workers left in the view.
 */
export const planned = (id: HarnessId, planner: Harness, worker: Harness, times: number): Harness =>
  composite(id, 'plan by', [planner, worker], ({ goal }, _caps, ctx) =>
    Effect.gen(function* () {
      const played = new Set<string>();
      for (let i = 0; i < Math.max(1, times); i++) {
        const plan = yield* ctx.run(planner, goal);
        if (plan.outcome.status === 'suspended') return { claim: passOn(plan.outcome) };
        if (plan.outcome.status === 'solved') break;
        if (BOUNDS.has(plan.outcome.reason)) return { claim: passOn(plan.outcome) };
        // a planner that, before any step, ends any other way than «nothing more» has answered for the whole system:
        // not ours, not allowed, or it failed
        if (i === 0 && plan.outcome.reason !== 'partial') return { claim: passOn(plan.outcome) };
        // after a step, the kernel refuses to ask the planner the same thing over the same view: the plan has nothing more to give
        if (plan.outcome.reason === 'loop') break;
        const step = plan.outcome.goal;
        const key = goalKey(step);
        // nothing more, or a step this plan already played: naming it again adds nothing
        if (key === goalKey(goal) || played.has(key)) break;
        played.add(key);
        const done = yield* ctx.run(worker, step);
        if (done.outcome.status === 'suspended') return { claim: passOn(done.outcome) };
        if (done.outcome.status === 'residual' && BOUNDS.has(done.outcome.reason)) return { claim: passOn(done.outcome) };
        // a circle inside the step: before any step it is the system's own shape, after one it is a repeat
        if (done.outcome.status === 'residual' && done.outcome.reason === 'loop') {
          if (i === 0) return { claim: passOn(done.outcome) };
          break;
        }
      }
      return { claim: residual('partial', goal) };
    }),
  );

/**
 * A system of harnesses as one harness: each goal goes to the harness the deployment's policy picks among `registry`,
 * and what that one leaves goes to the next pick, until the goal is solved, the run suspends, nobody takes what
 * remains, or the kernel's bounds end it. Which harness comes next is never a harness's word: a residual names where
 * it belongs, and the policy decides.
 */
export const routed = (id: HarnessId, registry: readonly Harness[]): Harness =>
  composite(id, 'routing over', registry, ({ goal }, _caps, ctx) =>
    Effect.gen(function* () {
      let current: Goal = goal;
      let from: HarnessId | null = null;
      const tried = new Map<string, Set<HarnessId>>();
      for (;;) {
        const key = goalKey(current);
        const here = tried.get(key) ?? new Set<HarnessId>();
        tried.set(key, here);
        const next = ctx.pick(current, registry, here, from);
        if (!next) return { claim: residual('no_harness', current) };
        here.add(next.declares.id);
        const r = yield* ctx.run(next, current);
        if (r.outcome.status !== 'residual' || ENDS.has(r.outcome.reason)) return { claim: passOn(r.outcome) };
        from = next.declares.id;
        current = r.outcome.goal;
      }
    }),
  );
