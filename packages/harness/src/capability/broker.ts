// Harness library · `capability/`: the one place a harness's calls go through. A harness never holds a backend: it holds
// handles the broker made for the capabilities it named, cut to what its goal's grant allows. Each call is checked
// (granted, not consequential, inside the budget and the deadline), counted under the harness's name, and answered with
// the value and the id of an evidence record the broker wrote: the root the value goes back to and the integrity of its
// source. So a fact can only cite what was really observed, and what a run was shown is known without asking it.
//
// A call is a program (Effect): it fails with one of two typed errors, `CapabilityDenied`
// (the broker did not make it) or `BackendFailed` (the backend threw), and the run's deadline bounds it by interrupting
// it, which aborts the signal the backend was handed. A backend itself stays plain code with promises: an adapter. One
// whose own code is a program (a tool that reads through services) may answer that program, wrapped by `program` and
// with everything it needs already provided: the broker runs it in the call's own fiber, so the deadline and a stop
// interrupt it as they do the call, and no promise sits between the two.
import { Data, Effect, Exit, Result } from 'effect';
import type { EvidenceId, HarnessId, Ids } from '../base/index.ts';
import { fingerprint, jsonCopy, NOT_JSON } from '../base/index.ts';
import { type Evidence, type Integrity, meet } from '../belief/index.ts';
import type { WorldEvent } from '../world/index.ts';
import { type AnyCapability, type Api, type Backends, type CapabilityDef, type Defs, isConsequential } from './define.ts';
import { allows, type Grant } from './grant.ts';
import type { Limits, Meter, Usage } from './meter.ts';

/** A backend's answer that is a program to run, told apart from a value by what made it: no value read from JSON is one. */
class Program {
  readonly effect: Effect.Effect<unknown, unknown>;
  constructor(effect: Effect.Effect<unknown, unknown>) {
    this.effect = effect;
  }
}

/**
 * What a backend answers when its own code is a program: the broker runs it in the call. The program needs nothing of
 * the context (whoever built the backend provided it). An answer that is not wrapped here is a value, whatever it holds.
 */
export const program = <A, E>(effect: Effect.Effect<A, E>): unknown => new Program(effect);

/** What a call answers: the value, and the evidence a fact drawn from it cites. */
export interface Observed<T> {
  value: T;
  evidence: EvidenceId;
}

/** A capability as a harness holds it: each call a program that answers what was observed, or fails with why not. */
export type Handle<A extends Api<A>> = { readonly [K in keyof A]: (args: Parameters<A[K]>[0]) => Effect.Effect<Observed<Awaited<ReturnType<A[K]>>>, CallFailed> };
export type Handles<D extends Defs> = { readonly [K in keyof D]: D[K] extends CapabilityDef<infer A> ? (A extends Api<A> ? Handle<A> : never) : never };

/** Why the broker did not make a call. Closed words. */
export const DENIALS = ['not_granted', 'consequential', 'past_deadline', 'over_budget', 'no_backend', 'unknown_call', 'run_ended', 'not_json'] as const;
export type Denial = (typeof DENIALS)[number];

/** The broker did not make the call, and says why in a closed word. */
export class CapabilityDenied extends Data.TaggedError('CapabilityDenied')<{ readonly denial: Denial; readonly capability: string; readonly call: string }> {}

/** The backend was called and threw. What it threw is kept for the log; a model is told a closed word, never its message. */
export class BackendFailed extends Data.TaggedError('BackendFailed')<{ readonly capability: string; readonly call: string; readonly cause: unknown }> {}

/** How a call fails. */
export type CallFailed = CapabilityDenied | BackendFailed;

/** Whether a failure is the run's own bounds (its budget or its time), which the kernel names, rather than the call's. */
/** The out-of-bounds refusals the broker itself issued: a harness can build a `CapabilityDenied`, never make the kernel believe it. */
const ISSUED = new WeakSet<object>();
const issue = (denial: Denial, capability: string, call: string): CapabilityDenied => {
  const error = new CapabilityDenied({ denial, capability, call });
  ISSUED.add(error);
  return error;
};
/** A call refused because the run was out of budget or time, as the broker refused it: a refusal a harness made up is not one. */
export const isOutOfBounds = (error: unknown): boolean => error instanceof CapabilityDenied && ISSUED.has(error) && (error.denial === 'over_budget' || error.denial === 'past_deadline');

/** One call as the trace keeps it: names, how it ended and how long it took; never an argument or an answer. */
export interface CallEvent {
  type: 'call';
  harness: HarnessId;
  capability: string;
  call: string;
  ok: boolean;
  denial?: Denial;
  evidence?: EvidenceId;
  ms: number;
  at: number;
}

export interface BrokerDeps {
  backends: Backends;
  meter: Meter;
  limits: Limits;
  ids: Ids;
  now(): number;
  /** Epoch ms after which no call starts. */
  deadline: number;
  emit(event: WorldEvent | CallEvent): void;
}

/** What one run was shown through its handles. */
export interface Exposure {
  /** The lowest integrity among the answers the run received; `record` when it received none. */
  lowest(): Integrity;
  evidence(): readonly EvidenceId[];
}

/** The integrity of one call's answers, and of one answer: what the answer says can lower its label, never raise it. */
export const integrityOf = (def: AnyCapability, call: string, args?: unknown, result?: unknown): Integrity => {
  // a call's own label is read only from a key the table itself has: `constructor` is no call with a label
  const declared = (def.lower && Object.hasOwn(def.lower, call) ? def.lower[call] : undefined) ?? def.integrity;
  const own = result === undefined ? undefined : def.lowerWhen?.(call, args, result);
  return own === undefined ? declared : meet(declared, own);
};

/**
 * One observation, recorded: the evidence a call's answer is cited by. A capability's own code that throws on an answer
 * it did not expect cannot unmake the call: its root falls back to the call itself, and its integrity to the lowest.
 */
export function observe(def: AnyCapability, call: string, args: unknown, value: unknown, harness: HarnessId, deps: BrokerDeps): Evidence {
  const plain = (): string => {
    try {
      return `${def.name}:${call}:${fingerprint(args)}`;
    } catch {
      return `${def.name}:${call}`;
    }
  };
  let root: string;
  let integrity: Integrity;
  try {
    const own = def.rootOf?.(call, args, value);
    root = typeof own === 'string' ? own : plain();
  } catch {
    root = plain();
  }
  try {
    integrity = integrityOf(def, call, args, value);
  } catch {
    integrity = 'untrusted';
  }
  const evidence: Evidence = {
    id: deps.ids.next('e'),
    root,
    integrity,
    source: { capability: def.name, call },
    by: harness,
    at: deps.now(),
  };
  deps.emit({ type: 'evidence', evidence });
  return evidence;
}

/** What a backend's call is handed after its arguments: a signal that aborts when the run's deadline passes. */
export interface CallOptions {
  signal: AbortSignal;
}

/** A call's answer, and the evidence it was recorded as. */
interface Made {
  observed: Observed<unknown>;
  evidence: Evidence;
}

/**
 * A backend's call, made, bounded by the run's deadline and counted. Fails with why it was not made, or with what the
 * backend threw. A call is counted when it is made, so one cut short (by the harness itself, the deadline or a stop)
 * still counts; one that did not answer is priced from what it sent (`spent` with no answer), never as free.
 */
const make = (def: AnyCapability, call: string, given: unknown, harness: HarnessId, deps: BrokerDeps): Effect.Effect<Made, CallFailed> =>
  Effect.suspend(() => {
    const started = deps.now();
    const denied = (denial: Denial): Effect.Effect<never, CapabilityDenied> => {
      deps.emit({ type: 'call', harness, capability: def.name, call, ok: false, denial, ms: 0, at: started });
      return Effect.fail(issue(denial, def.name, call));
    };
    if (started >= deps.deadline) return denied('past_deadline');
    if (deps.meter.over(deps.limits) !== null) return denied('over_budget');
    // a capability's backend is read only from a key the table itself has, whatever the capability is named
    const backend = Object.hasOwn(deps.backends, def.name) ? deps.backends[def.name] : undefined;
    if (!backend) return denied('no_backend');
    // a backend may be a plain object or an instance: its own calls and its class's, never Object's
    const fn = call in Object.prototype ? undefined : (backend as Record<string, unknown>)[call];
    if (typeof fn !== 'function') return denied('unknown_call');
    // What a call is made with: one JSON copy of the arguments, taken once. The backend is handed it, the meter measures
    // it and the evidence reads it, so a getter, a `toJSON` or a hidden field cannot make it look smaller to one than to
    // another. Every capability takes JSON.
    const args = jsonCopy(given);
    if (args === NOT_JSON) return denied('not_json');
    // counted as made before it is made: a model call is one whether or not it answers
    const counted = def.effect === 'model' ? 1 : 0;
    deps.meter.add(harness, { calls: 1, modelCalls: counted });
    /** What the rest of a call spent, past the call itself: what `spent` says, less the call counted already. */
    const rest = (value: unknown): Partial<Usage> => {
      const { calls: _calls, modelCalls, ...usage } = def.spent?.(call, args, value) ?? {};
      return { ...usage, modelCalls: Math.max(0, (modelCalls ?? counted) - counted) };
    };
    /**
     * A call that did not answer, once, in the trace. One cut short (by whoever runs it, or the deadline) is priced as
     * the capability prices a call with no answer, since the provider may have gone on with it; one the backend failed
     * is counted as a call, with its time, and no dollars: a provider does not bill a call it refused.
     */
    let settled = false;
    const unanswered = (denial?: Denial, cut = true): void => {
      if (settled) return;
      settled = true;
      const ms = deps.now() - started;
      let usage: Partial<Usage> = {};
      try {
        if (cut) usage = rest(undefined);
      } catch {
        // a capability that cannot price a call with no answer: the call and its time are counted all the same
      }
      deps.meter.add(harness, { ...usage, ms });
      deps.emit({ type: 'call', harness, capability: def.name, call, ok: false, ...(denial ? { denial } : {}), ms, at: started });
    };
    const failed = (cause: unknown): BackendFailed => new BackendFailed({ capability: def.name, call, cause });
    const called = Effect.tryPromise({
      try: async (signal) => (fn as (args: unknown, opts: CallOptions) => unknown).call(backend, args, { signal }),
      catch: failed,
    });
    // a backend that answered a program (`program`): run here, in the call's fiber. How it fails is the backend's failure.
    // Only what `program` made is one: an answer that merely looks like a program (a document with its keys) is a value.
    // A program handed back unwrapped was never run, and is no answer: the backend failed, and says how to its author.
    const answer = Effect.flatMap(called, (out) => {
      if (out instanceof Program) return Effect.mapError(out.effect, failed);
      const unrun = Effect.isEffect(out) && Object.getPrototypeOf(out) !== Object.prototype;
      return unrun ? Effect.fail(failed(new Error('a backend answered a program it did not wrap with program(): it was not run'))) : Effect.succeed(out);
    });
    // at the run's deadline the call is interrupted (its signal aborts) and abandoned, whether or not it listens
    const left = deps.deadline - started;
    const bounded: Effect.Effect<unknown, CallFailed> =
      Number.isFinite(left) && left < 2 ** 31 ? Effect.timeoutOrElse(answer, { duration: left, orElse: () => Effect.fail(issue('past_deadline', def.name, call)) }) : answer;
    const program = Effect.gen(function* () {
      const answered = yield* Effect.result(bounded);
      if (Result.isFailure(answered)) {
        const error = answered.failure;
        // refused here, the call was cut at the deadline; otherwise the backend failed it
        unanswered(error._tag === 'CapabilityDenied' ? error.denial : undefined, error._tag === 'CapabilityDenied');
        return yield* Effect.fail(error);
      }
      const value = answered.success;
      // The backend answered: the call was made, whatever the capability's own code makes of the answer. A `spent` that
      // throws on an answer it did not expect prices it as a call that did not answer; the evidence falls back as
      // `observe` says. A change the backend made is never reported as not made.
      let usage: Partial<Usage>;
      try {
        usage = rest(value);
      } catch {
        try {
          usage = rest(undefined);
        } catch {
          usage = {};
        }
      }
      settled = true;
      const ms = deps.now() - started;
      deps.meter.add(harness, { ...usage, ms });
      const evidence = observe(def, call, args, value, harness, deps);
      deps.emit({ type: 'call', harness, capability: def.name, call, ok: true, evidence: evidence.id, ms, at: started });
      return { observed: { value, evidence: evidence.id }, evidence };
    });
    // cut short by whoever runs it (the harness's own timeout, a stop), or ended by a defect of a backend's program: it
    // was made, and is counted and traced all the same (a failure it already recorded above is recorded once)
    return Effect.onExit(program, (exit) => (Exit.isSuccess(exit) ? Effect.void : Effect.sync(() => unanswered())));
  });

/** A backend's call, made, bounded by the run's deadline and counted (`make`): what was observed. */
export const invoke = (def: AnyCapability, call: string, args: unknown, harness: HarnessId, deps: BrokerDeps): Effect.Effect<Observed<unknown>, CallFailed> =>
  Effect.map(make(def, call, args, harness, deps), (m) => m.observed);

/**
 * The handles of one run: one per capability the harness named, each allowing only what `granted` allows. A capability
 * whose calls change something or reach someone is never callable here: a harness proposes such a call as an intent
 * (effects.ts) and the kernel decides.
 */
export function handlesFor<D extends Defs>(defs: D, granted: Grant, harness: HarnessId, deps: BrokerDeps): { handles: Handles<D>; exposure: Exposure; close: () => void } {
  let lowest: Integrity = 'record';
  // a run's handles are its own while it runs: whatever it left running (a fiber it detached) gets nothing after
  let open = true;
  const seen: EvidenceId[] = [];
  // no prototype: a name a model wrote (`constructor`) finds a handle only if the harness named that capability
  const handles: Record<string, unknown> = Object.create(null);
  for (const [name, def] of Object.entries(defs)) {
    handles[name] = new Proxy(
      {},
      {
        get: (_target, call) => {
          // a handle is not a promise, and has no other property than its calls
          if (typeof call !== 'string' || call === 'then') return undefined;
          return (args: unknown): Effect.Effect<Observed<unknown>, CallFailed> =>
            Effect.suspend(() => {
              const refuse = (denial: Denial): Effect.Effect<never, CapabilityDenied> => {
                deps.emit({ type: 'call', harness, capability: def.name, call, ok: false, denial, ms: 0, at: deps.now() });
                return Effect.fail(issue(denial, def.name, call));
              };
              if (!open) return refuse('run_ended');
              if (!allows(granted, def.name, def.effect)) return refuse('not_granted');
              if (isConsequential(def.effect)) return refuse('consequential');
              // what it was shown is what the evidence says, read off the arguments the call was made with
              return Effect.map(make(def, call, args, harness, deps), ({ observed, evidence }) => {
                lowest = meet(lowest, evidence.integrity);
                seen.push(observed.evidence);
                return observed;
              });
            });
        },
      },
    );
  }
  return {
    handles: handles as Handles<D>,
    exposure: { lowest: () => lowest, evidence: () => [...seen] },
    close: () => {
      open = false;
    },
  };
}
