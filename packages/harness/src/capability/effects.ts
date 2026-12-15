// Harness library · `capability/`: a change to the world, as a value before it is an act. A harness cannot call a
// capability that writes or reaches someone: it proposes an intent (which call, with what, why, and how it is undone),
// and code decides whether it is performed, held for a person's endorsement or refused. An intent's id is a digest of
// what it would do for whom, so the same proposal after a retry or a resume is the same intent: performed once, and
// endorsed once. What was performed is in the log, with its compensation, so a later failure can put it back in
// reverse order. The research behind it: unverified writes were about a tenth of long-horizon failures, and work whose
// effects cannot be rolled back is where agent composition breaks.
import { Effect, Exit } from 'effect';
import type { EffectId, EvidenceId, HarnessId, Json } from '../base/index.ts';
import { fingerprint } from '../base/index.ts';
import type { Integrity } from '../belief/index.ts';
import type { AnyEvent } from '../world/index.ts';
import { type BrokerDeps, invoke, type Observed } from './broker.ts';
import type { AnyCapability, Api, CapabilityDef, EffectClass } from './define.ts';

/** What a harness writes: the call it wants made. The kernel stamps the rest. */
export interface IntentDraft {
  capability: string;
  call: string;
  args: Json;
  /** One sentence for whoever endorses it. */
  why: string;
  /** The call of the same capability that puts it back. */
  undo?: { call: string; args: Json };
}

export interface Intent extends IntentDraft {
  id: EffectId;
  effect: EffectClass;
  by: HarnessId;
  /** The lowest integrity of what drove it: the goal's taint and what the proposing run was shown. */
  taint: Integrity;
  /** The intention it serves: the root goal's id. */
  root: string;
  at: number;
}

/** An intent as a harness proposes it, typed by the capability's own calls. */
export const propose = <A extends Api<A>, K extends keyof A & string>(
  def: CapabilityDef<A>,
  call: K,
  args: Parameters<A[K]>[0] & Json,
  opts: { why: string; undo?: { call: keyof A & string; args: Json } },
): IntentDraft => ({ capability: def.name, call, args, why: opts.why, ...(opts.undo ? { undo: opts.undo } : {}) });

/** The same call with the same arguments for the same intention is the same intent. */
export const intentId = (draft: Pick<IntentDraft, 'capability' | 'call' | 'args'>, root: string): EffectId => `x${fingerprint([root, draft.capability, draft.call, draft.args])}`;

export const DECISIONS = ['perform', 'hold', 'refuse'] as const;
export type Decision = (typeof DECISIONS)[number];

export type EffectEvent =
  | { type: 'intent'; intent: Intent; decision: Decision; why: string }
  | { type: 'effect'; id: EffectId; status: 'performed' | 'failed' | 'compensated' | 'compensation_failed'; evidence?: EvidenceId; at: number }
  | { type: 'endorsed'; id: EffectId; by: string; at: number };

const isEffectEvent = (e: AnyEvent): e is EffectEvent => e.type === 'intent' || e.type === 'effect' || e.type === 'endorsed';

/** What a log says about its effects. */
export interface EffectsReading {
  /**
   * Every intent proposed, by id: as the rule last let it through (held or performed) when it ever did, and as it was
   * refused otherwise. The one a person is asked about, and whose way back is kept, is never a proposal the rule refused.
   */
  intents: Map<EffectId, Intent>;
  /** Done and not put back: the same intent is not done a second time while it is here. */
  performed: Set<EffectId>;
  /** Held for an endorsement that has not come. */
  held: Set<EffectId>;
  /** A person's yes that has not been used: it is spent when the change it covers is attempted. */
  endorsed: Map<EffectId, string>;
  /**
   * Refused, and neither standing nor waiting for a person now: what a request was not allowed and still is not. The
   * same change let through later and then put back, or failed, is refused again: only a change that stands, or one a
   * person is asked about, answers for a refusal.
   */
  refused: Set<EffectId>;
  /** Performed and not put back, oldest first: what a compensation would undo, newest first. */
  standing: EffectId[];
}

export function readEffects(log: readonly AnyEvent[]): EffectsReading {
  const r: EffectsReading = { intents: new Map(), performed: new Set(), held: new Set(), endorsed: new Map(), refused: new Set(), standing: [] };
  /** The ids the rule let through at least once. */
  const allowed = new Set<EffectId>();
  /** The ids the rule refused at least once: whether each still is is read at the end, off what stands. */
  const refusedOnce = new Set<EffectId>();
  for (const e of log) {
    if (!isEffectEvent(e)) continue;
    if (e.type === 'intent') {
      const id = e.intent.id;
      if (e.decision === 'refuse') {
        // The same change, proposed again by something the rule refuses, replaces nothing: its reason and its way back
        // may be the words of what tainted it, and the person is asked about the proposal that was let through.
        if (!allowed.has(id)) r.intents.set(id, e.intent);
        refusedOnce.add(id);
        continue;
      }
      allowed.add(id);
      r.intents.set(id, e.intent);
      if (e.decision === 'hold' && !r.performed.has(id)) r.held.add(id);
    } else if (e.type === 'endorsed') {
      r.endorsed.set(e.id, e.by);
    } else if (e.status === 'performed') {
      r.performed.add(e.id);
      r.held.delete(e.id);
      r.standing.push(e.id);
      // one yes, one attempt: the same change proposed again, after this one was put back or failed, is asked again
      r.endorsed.delete(e.id);
    } else if (e.status === 'failed') {
      r.endorsed.delete(e.id);
    } else if (e.status === 'compensated') {
      // put back: it no longer stands, and it is no longer «done», so the same change proposed again is made again
      r.standing = r.standing.filter((id) => id !== e.id);
      r.performed.delete(e.id);
    }
  }
  for (const id of refusedOnce) if (!r.held.has(id) && !r.performed.has(id)) r.refused.add(id);
  return r;
}

export interface EffectDeps extends Omit<BrokerDeps, 'emit'> {
  emit(event: Parameters<BrokerDeps['emit']>[0] | EffectEvent): void;
  /** Every capability an intent may name, by its name. */
  defs: Readonly<Record<string, AnyCapability>>;
}

/** The capability an intent names, read only from a key the table itself has: an intent that names `constructor` names none. */
const defOf = (defs: Readonly<Record<string, AnyCapability>>, name: string): AnyCapability | undefined => (Object.hasOwn(defs, name) ? defs[name] : undefined);

/**
 * An intent, performed once: the backend's call, counted and recorded. A second call for the same intent answers nothing
 * and does nothing. Never fails: whatever went wrong (a denial, a backend that threw, a defect) is the change «failed».
 */
export const perform = (intent: Intent, log: readonly AnyEvent[], deps: EffectDeps): Effect.Effect<Observed<unknown> | null> =>
  Effect.suspend(() => {
    if (readEffects(log).performed.has(intent.id)) return Effect.succeed(null);
    const failed = (): null => {
      deps.emit({ type: 'effect', id: intent.id, status: 'failed', at: deps.now() });
      return null;
    };
    const def = defOf(deps.defs, intent.capability);
    if (!def) return Effect.sync(failed);
    return Effect.map(Effect.exit(invoke(def, intent.call, intent.args, intent.by, deps)), (exit) => {
      if (!Exit.isSuccess(exit)) return failed();
      deps.emit({ type: 'effect', id: intent.id, status: 'performed', evidence: exit.value.evidence, at: deps.now() });
      return exit.value;
    });
  });

/** How long one compensation may take, whatever is left of the run's own time. */
export const COMPENSATION_MS = 10_000;

/**
 * The standing effects among `ids` put back, newest first, each by the compensation its intent named. One with no
 * compensation stays, and is counted: whoever reads the result is told what could not be undone. A compensation is not
 * bound by the run's limits or its deadline: a try is most often discarded because the run ran out of one of them, and
 * the change it made would otherwise stay. It has a short time of its own, and is still counted by the meter.
 */
export const compensate = (ids: readonly EffectId[], log: readonly AnyEvent[], given: EffectDeps): Effect.Effect<{ undone: number; left: number }> =>
  Effect.gen(function* () {
    const reading = readEffects(log);
    let undone = 0;
    let left = 0;
    for (const id of [...reading.standing].reverse()) {
      if (!ids.includes(id)) continue;
      const intent = reading.intents.get(id);
      const def = intent ? defOf(given.defs, intent.capability) : undefined;
      if (!intent?.undo || !def) {
        left += 1;
        continue;
      }
      // each has its own time: one slow undo does not leave the ones after it untried
      const deps: EffectDeps = { ...given, limits: {}, deadline: given.now() + COMPENSATION_MS };
      const exit = yield* Effect.exit(invoke(def, intent.undo.call, intent.undo.args, intent.by, deps));
      if (Exit.isSuccess(exit)) {
        deps.emit({ type: 'effect', id, status: 'compensated', at: deps.now() });
        undone += 1;
      } else {
        deps.emit({ type: 'effect', id, status: 'compensation_failed', at: deps.now() });
        left += 1;
      }
    }
    return { undone, left };
  });
