// Harness library · `kernel/`: the kernel's reading of what a harness answered (steps 6 to 9 of a run): its operations
// labelled and applied, the changes it proposes decided by the policy, its claim made an outcome only the goal's own
// test can call solved, and a try that did not solve put back.
import { Effect } from 'effect';
import type { EffectId } from '../base/index.ts';
import { type Integrity, meet } from '../belief/index.ts';
import { type IntentDraft, readEffects } from '../capability/index.ts';
import type { Goal, GoalDraft, Outcome } from '../goal/index.ts';
import type { Declaration } from '../topology/index.ts';
import type { HarnessResult, Proposal } from '../unit/index.ts';
import { applyOps, holds, project, type WorldView } from '../world/index.ts';
import type { RunLog } from './log.ts';
import { isGoal, type MachineConfig, type RunState, type Services } from './state.ts';
import { type Denial, settle } from './verdicts.ts';

/** What the reading of an answer decided, for the run's trace and its ending. */
export interface Reading {
  outcome: Outcome;
  kept: boolean;
  standing: number;
  facts: number;
  refused: number;
  held: number;
  ceiling: Integrity | undefined;
}

/** What the run that reads the answer lends the reading: its request's state and the run's own closures. */
export interface Answering {
  svc: Services;
  cfg: MachineConfig;
  st: RunState;
  declares: Declaration;
  goal: Goal;
  log: RunLog;
  atomic: boolean | undefined;
  /** The lowest integrity of what shaped the run so far. */
  runTaint: () => Integrity;
  /** The changes the run proposed while it went on that wait for a person. */
  heldDuring: readonly EffectId[];
  /** The first denial of the request's state that belongs to this run. */
  deniedFrom: number;
  /** The changes refused before this run started. */
  refusedBefore: ReadonlySet<EffectId>;
  settleIntent: (draft: IntentDraft, during: boolean) => Effect.Effect<Proposal>;
  stamp: (from: Goal, draft: GoalDraft, shown: Integrity) => Goal;
  discard: (log: RunLog) => Effect.Effect<number>;
  viewOf: (log: RunLog, floor?: Integrity) => WorldView;
}

/**
 * Steps 6 to 9 of a run, over the JSON copy of what the harness answered. It may throw (a deployment's check that throws
 * on what was written, an answer of the wrong shape): the run that reads it treats that as the harness's crash.
 */
export const readAnswer = (a: Answering, result: HarnessResult): Effect.Effect<Reading> =>
  Effect.gen(function* () {
    const { svc, cfg, st, goal, log, atomic, runTaint, heldDuring, deniedFrom, refusedBefore, settleIntent, stamp, discard, viewOf } = a;
    const d = a.declares;
    // 6. its operations, labelled and applied by code; a batch that breaks a protected condition is not applied
    const ceiling = d.author === 'model' ? runTaint() : undefined;
    const applied = applyOps(log.all(), result.ops ?? [], { by: d.id, at: svc.now(), ids: st.ids, unsupported: meet('model', runTaint()), ...(ceiling ? { ceiling } : {}) });
    let broke = false;
    if (applied.events.length > 0 && goal.protect && goal.protect.length > 0) {
      const was = viewOf(log);
      const would = project([...log.all(), ...applied.events], svc.now(), cfg.view);
      broke = goal.protect.some((c) => holds(c, was, cfg.checks) && !holds(c, would, cfg.checks));
    }
    if (!broke) log.append(...applied.events);
    const facts = broke ? 0 : applied.events.filter((e) => e.type === 'fact').length;
    const refused = applied.events.filter((e) => e.type === 'refused').length;

    // 7. the changes it proposes: performed, held for a person, or refused, by the policy; with the ones it
    // proposed while it went on, which wait for a person all the same
    const held: EffectId[] = [...heldDuring];
    let effectFailed = false;
    for (const draft of broke ? [] : (result.intents ?? [])) {
      const settled = yield* settleIntent(draft, false);
      // the same change proposed more than once is one change waiting
      if (settled.decision === 'hold' && !held.includes(settled.id)) held.push(settled.id);
      else if (settled.decision === 'perform' && settled.state === 'failed') effectFailed = true;
    }
    // What was denied since this run started, by it or by any run it started, kept or discarded: a composite does not
    // un-say what a part was refused. A refused change counts while nobody has made or offered it since (the log's own
    // reading). A step nobody was allowed to take counts whatever ran afterwards: alternatives under different grants
    // are what `routed` is for (it passes over a harness the request may not use), and running one is asking for it.
    const since = st.denied.filter((x) => x.seq >= deniedFrom);
    const refusedSince = [...readEffects(log.all()).refused].some((id) => !refusedBefore.has(id)) || since.some((x) => x.what === 'change');
    const refusedHere: Denial | null = refusedSince ? 'effect_refused' : since.some((x) => x.what === 'step') ? 'step_not_authorized' : null;

    // 8. its claim becomes an outcome: «solved» is true only if the goal's own test says so
    const claim = result.claim;
    const note = claim.note ? { note: claim.note } : {};
    let outcome: Outcome;
    if (broke) outcome = { status: 'residual', reason: 'protected', goal };
    else if (effectFailed) outcome = { status: 'residual', reason: 'failed', goal, note: 'effect_failed' };
    else if (held.length > 0)
      outcome = {
        status: 'suspended',
        awaiting: { kind: 'endorsement', what: `${held.length} proposed change${held.length === 1 ? ' needs' : 's need'} a person's yes`, intents: held },
        goal,
      };
    else if (claim.status === 'solved') {
      const verified = goal.done ? holds(goal.done, viewOf(log), cfg.checks) : false;
      outcome = goal.done && !verified ? { status: 'residual', reason: 'unverified', goal } : { status: 'solved', verified, ...note };
    } else if (claim.status === 'suspended') outcome = { status: 'suspended', awaiting: claim.awaiting, goal, ...note };
    else {
      const next = claim.goal === undefined ? goal : isGoal(claim.goal) ? (st.goals.get(claim.goal.id) ?? goal) : stamp(goal, claim.goal, runTaint());
      outcome = { status: 'residual', reason: claim.reason, goal: next, ...note };
    }
    // A change the rule refused was neither made nor offered, and a step nobody was allowed to take was not taken: the
    // run it happened in, and every run that started that one, does not get to call the goal solved, whichever part of
    // it says so; however else it ended, a run that waits or hands the goal on carries the word as its note.
    outcome = settle(outcome, goal, refusedHere);

    // 9. a try that did not solve leaves no fact, and what it did to the world is put back
    let kept = true;
    let standing = 0;
    if (atomic) {
      if (outcome.status === 'residual') {
        kept = false;
        standing = yield* discard(log);
      } else log.commit();
    }

    return { outcome, kept, standing, facts, refused, held: held.length, ceiling };
  });
