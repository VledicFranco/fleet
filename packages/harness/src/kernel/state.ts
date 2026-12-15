// Harness library · `kernel/`: what the machine that runs harnesses is given and keeps: the services whoever runs the
// kernel provides, its configuration, the state one request's run keeps between its steps, and the machine's own shape.
import type { EffectId, GoalId, HarnessId, Ids } from '../base/index.ts';
import type { Integrity } from '../belief/index.ts';
import type { AnyCapability, Backends, EffectDeps, Intent, Limits, Meter } from '../capability/index.ts';
import type { Goal, GoalDraft } from '../goal/index.ts';
import type { Policy } from '../policy/index.ts';
import type { Competence } from '../topology/index.ts';
import type { Delegated, Harness } from '../unit/index.ts';
import type { CheckRegistry, ViewPolicy, WorldView } from '../world/index.ts';
import type { Effect } from 'effect';
import type { RunLog, TraceEvent } from './log.ts';

/** What whoever runs the kernel provides: time, a log, a deadline, the capabilities' backends and the person's stop. */
export interface Services {
  now(): number;
  log(level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>, err?: unknown): void;
  deadline: number;
  backends: Backends;
  halted(): boolean;
}

export interface MachineConfig {
  policy: Policy;
  view: ViewPolicy;
  checks: CheckRegistry;
  limits: Limits;
  competence: Competence;
  random: () => number;
  /** How deep harnesses may run one another. */
  maxDepth: number;
  /** The most runs of any harness one request may take: the bound on work that calls no capability and spends no money. */
  maxRuns: number;
}

/** What one request's run keeps between its steps. */
export interface RunState {
  ids: Ids;
  meter: Meter;
  trace: TraceEvent[];
  /** Every goal the kernel stamped, by id: a harness hands back an id, never a goal of its own making. */
  goals: Map<GoalId, Goal>;
  /** Every capability a harness of this run named, by name. */
  defs: Map<string, AnyCapability>;
  /** Harness, goal and view already run together: the same three again is a circle. */
  seen: Set<string>;
  /** How many runs this request has started. */
  runs: number;
  /**
   * What this leg of the request was not allowed and that leaves no intent in the log: a step nobody was allowed to
   * take (a harness stopped for lack of authority, or a goal for which every harness of its place was barred and
   * nobody ran) and a change proposed under a name nobody declared. `seq` orders them, so a run tells what happened
   * since it started. They are written to the log when the request ends.
   */
  denied: Denied[];
  deniedSeq: number;
  path: { goal: GoalId; by?: HarnessId; left?: string }[];
  /** The changes being made right now, by id: the same one proposed again while its backend has not answered is not made twice. */
  making: Set<EffectId>;
}

export interface Denied {
  seq: number;
  what: 'step' | 'change';
  goal: GoalId;
  region?: string;
}

/** A goal the kernel stamped (an id and a root), as against a draft a harness wrote. */
export const isGoal = (g: Goal | GoalDraft): g is Goal => typeof (g as Goal).id === 'string' && typeof (g as Goal).root === 'string';

export interface Machine {
  /** Never fails: however the harness ends, its run is an outcome. */
  run(h: Harness, goal: Goal, opts: { atomic?: boolean }, depth: number, log: RunLog): Effect.Effect<Delegated>;
  viewOf(log: RunLog, floor?: Integrity): WorldView;
  effectDeps(log: RunLog): EffectDeps;
  /** An intent, performed, and what was done written into the world view. False when it could not be performed. */
  carryOut(intent: Intent, log: RunLog): Effect.Effect<boolean>;
}
