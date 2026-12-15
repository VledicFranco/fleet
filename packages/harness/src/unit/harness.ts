// Harness library · `unit/`: the unit of composition. A harness is a function of a goal and a world view that answers
// what remains and what it learned: `(goal, view) → (claim, operations, intents)`. Everything it may touch arrives as
// an argument (the handles of the capabilities it named), everything it changes leaves as a value (operations on the
// view, intents on the world), and how it works inside is its own affair: one model call, a loop, code, or other
// harnesses it runs through the kernel. So two harnesses compose like functions, and a system of harnesses is a harness.
//
// Its inside is a program (Effect): each call of a handle and each run of another harness is a step it yields. The
// program requires no service: what it may reach arrives as its arguments, and the compiler refuses one that asks the
// context for anything else, so a harness cannot get at a backend, a log or a clock it was not handed.
import type { Effect } from 'effect';
import type { EffectId, HarnessId } from '../base/index.ts';
import type { Integrity } from '../belief/index.ts';
import { type CallFailed, type Defs, grantOf, type Handles, type IntentDraft, type Observed, type Usage } from '../capability/index.ts';
import type { Claim, Goal, GoalDraft, Intention, Outcome } from '../goal/index.ts';
import type { Author, Declaration, Region } from '../topology/index.ts';
import type { LabelledOp, WorldView } from '../world/index.ts';

export interface RunInput {
  goal: Goal;
  /** The world view this harness may read: the facts at or above its floor. */
  view: WorldView;
  /** What was first asked, and the hands the goal has passed through. */
  intention: Intention;
  /** Epoch ms after which nothing new should start. */
  deadline: number;
}

/** What a run answers. Its operations are applied, and its intents decided, by the kernel. */
export interface HarnessResult {
  claim: Claim;
  ops?: readonly LabelledOp[];
  intents?: readonly IntentDraft[];
}

/**
 * What a run is: a program that answers its result and may fail only as a call fails (the kernel names a run that ran
 * out of budget or time, and calls any other failure a crash), or, for a harness that calls nothing, the result itself.
 */
export type HarnessRun = Effect.Effect<HarnessResult, CallFailed> | HarnessResult;

/** What running another harness answered: the outcome, the view after it, and the goal as it now stands. */
export interface Delegated {
  outcome: Outcome;
  view: WorldView;
  goal: Goal;
  /**
   * The lowest integrity of what shaped that run: its goal, what it read and what the runs it started handed back. The
   * words of its outcome (the goal that remains, its note) are no better than this, whatever the view shows.
   */
  taint: Integrity;
}

/** What the kernel lends a run besides its handles. */
export interface Ctx {
  /**
   * Another harness on a goal, through the kernel: its own handles (the goal's grant met with what it declared), its
   * operations applied and labelled, its claim verified. A draft becomes one more hop of this goal. `atomic`: unless
   * it ends solved, nothing it wrote stays and what it performed is put back. The view handed back is cut at this
   * harness's floor; and a harness a model drives is handed, of a run more tainted than its floor, only how it ended:
   * the goal as it gave it and no note.
   */
  run(child: Harness, goal: Goal | GoalDraft, opts?: { atomic?: boolean }): Effect.Effect<Delegated>;
  /**
   * The harness the deployment's policy sends a goal to, among `among`: allowed from `from`, able to work under the
   * goal's grant, on the goal's region (or resembling its words), ranked by what each has shown. Null when none takes it.
   */
  pick(goal: Goal, among: readonly Harness[], tried: ReadonlySet<HarnessId>, from: HarnessId | null): Harness | null;
  /** The view as it stands now, after whatever this run delegated. */
  view(): WorldView;
  now(): number;
  /** What the whole run has spent so far. */
  spent(): Usage;
  /** A line in the trace: a closed word and counts, never content. */
  note(event: string, fields?: Readonly<Record<string, string | number | boolean>>): void;
  /**
   * A change, proposed while the run goes on, and what the policy decided of it at once: performed now (its answer
   * comes back), held for a person's yes (with what the capability prepared to show them, when it prepares a preview),
   * or refused. The same rule, the same record and the same once-only as a change a run hands back at its end; a loop
   * that must read what became of a change before it goes on (a conversation that tells the person what it prepared)
   * asks here. Never fails: a change that could not be made says so.
   */
  propose(draft: IntentDraft): Effect.Effect<Proposal>;
  /** The lowest integrity of what shaped this run so far: its goal, every answer it was handed and, for a model under a strict policy, what it was shown. What a change it proposed now would be judged by. */
  taint(): Integrity;
}

/** What became of a change a run proposed while it went on (`Ctx.propose`). */
export type Proposal =
  /** Made now: what the backend answered. */
  | { decision: 'perform'; id: EffectId; state: 'made'; observed: Observed<unknown> }
  /** Allowed and not made now: this very change was already made in this request (it is not made twice), or it was tried and the backend failed. */
  | { decision: 'perform'; id: EffectId; state: 'already' | 'failed' }
  /** Waits for a person's yes. `preview`: what the capability prepared to show them; null when it prepares none, or could not. */
  | { decision: 'hold'; id: EffectId; preview: Observed<unknown> | null }
  /** Neither made nor offered: the policy's closed word, or `unknown_capability`, `unknown_call`, `not_json`. */
  | { decision: 'refuse'; why: string };

export interface Harness<D extends Defs = Defs> {
  readonly declares: Declaration;
  /** The capabilities it names: the only things it can reach. */
  readonly uses: D;
  /** The harnesses it runs, when it is made of others: what a map of the whole system is read from. */
  readonly parts?: readonly Harness[];
  /** Its own look at a goal before it is run: false sends the goal to the next candidate at no cost. */
  accepts?(goal: Goal, view: WorldView): boolean;
  run(input: RunInput, caps: Handles<D>, ctx: Ctx): HarnessRun;
}

export interface HarnessSpec<D extends Defs> {
  id: HarnessId;
  summary: string;
  regions: readonly Region[];
  version?: string;
  /** Who chooses what it writes. A harness that asks a model and copies its words is `model`. */
  author?: Author;
  floor?: Integrity;
  understands?: readonly string[];
  uses?: D;
  /** The names it gave the capabilities it can work without; every other one it names is needed. */
  optional?: readonly (keyof D & string)[];
  parts?: readonly Harness[];
  accepts?(goal: Goal, view: WorldView): boolean;
  run(input: RunInput, caps: Handles<D>, ctx: Ctx): HarnessRun;
}

/** A harness from its parts. Its grant is read off the capabilities it names, so what it says it may touch is what it is handed. */
export function harness<D extends Defs = Record<never, never>>(spec: HarnessSpec<D>): Harness<D> {
  const uses = (spec.uses ?? {}) as D;
  const usesModel = Object.values(uses).some((d) => d.effect === 'model');
  return {
    declares: {
      id: spec.id,
      version: spec.version ?? '1',
      summary: spec.summary,
      regions: spec.regions,
      grant: grantOf(uses),
      needs: Object.entries(uses)
        .filter(([key]) => !(spec.optional ?? []).includes(key))
        .map(([, def]) => def.name)
        .sort(),
      author: spec.author ?? (usesModel ? 'model' : 'code'),
      floor: spec.floor ?? 'model',
      understands: spec.understands ?? [],
    },
    uses,
    ...(spec.parts ? { parts: spec.parts } : {}),
    ...(spec.accepts ? { accepts: spec.accepts } : {}),
    run: spec.run,
  };
}

/**
 * Every harness of a system, itself first, each once: what a deployment pins, maps and reads capabilities from. Two
 * different harnesses under one id are both listed, so whoever checks a system sees the clash (`twins`).
 */
export function everyHarness(system: Harness): Harness[] {
  const out = new Set<Harness>();
  const walk = (h: Harness): void => {
    if (out.has(h)) return;
    out.add(h);
    for (const p of h.parts ?? []) walk(p);
  };
  walk(system);
  return [...out];
}

/** The ids two different harnesses of a system share. A pin, a transition and a competence count are all by id, so a twin would borrow another's. */
export function twins(system: Harness): HarnessId[] {
  const seen = new Map<HarnessId, number>();
  for (const h of everyHarness(system)) seen.set(h.declares.id, (seen.get(h.declares.id) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([id]) => id);
}
