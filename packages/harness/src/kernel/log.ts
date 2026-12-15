// Harness library · `kernel/`: the run's log, and its trace. The log is the world: evidence, facts, intents and effects,
// append-only, and what a world view is projected from. A part that is tried writes to a fork of it: a fork reads
// everything before it and its own lines, and ends by being appended to the log it came from, whole or cut to what
// really happened (what was observed and what was done), so a failed try leaves no fact behind and no act unrecorded.
// The trace is what the kernel did (which harness ran on which goal, how it ended, what it spent): names and counts,
// never content, and never forked.
import type { GoalId, HarnessId } from '../base/index.ts';
import type { Integrity } from '../belief/index.ts';
import type { CallEvent } from '../capability/index.ts';
import type { Outcome, Reason } from '../goal/index.ts';
import type { AnyEvent } from '../world/index.ts';

export interface RunLog {
  /** Every line this log can read: the ones before its fork point and its own. */
  all(): readonly AnyEvent[];
  /** The lines written to this log since it was forked. */
  own(): readonly AnyEvent[];
  append(...events: AnyEvent[]): void;
  fork(): RunLog;
  /** A fork's own lines appended to the log it came from: all of them, or the ones `keep` accepts. */
  commit(keep?: (event: AnyEvent) => boolean): void;
}

export function runLog(from: readonly AnyEvent[] = [], parent?: RunLog): RunLog {
  const own: AnyEvent[] = parent ? [] : [...from];
  const self: RunLog = {
    all: () => (parent ? [...parent.all(), ...own] : own),
    own: () => own,
    append: (...events) => {
      own.push(...events);
    },
    fork: () => runLog([], self),
    commit: (keep) => {
      if (parent) parent.append(...(keep ? own.filter(keep) : own));
      own.length = parent ? 0 : own.length;
    },
  };
  return self;
}

/**
 * What a discarded try still leaves in the log: what was observed and what was done to the world, never what it
 * concluded. A change it proposed and nobody has agreed to goes with it: left in the log it would wait for a yes, and a
 * later yes would make a change of a try that no longer stands.
 */
export const happened = (event: AnyEvent): boolean =>
  event.type === 'evidence' || event.type === 'effect' || event.type === 'endorsed' || event.type === 'denied' || (event.type === 'intent' && (event as { decision?: unknown }).decision !== 'hold');

/**
 * What the kernel did not allow and that leaves no intent behind: a step nobody was allowed to take (`step`, with the
 * place on the map it was for) or a change proposed under a name nobody declared (`change`). Written when a request
 * ends, so that one taken up again after a person's yes still knows it. Closed words and a place on the map: never a
 * name or a sentence somebody chose.
 */
export interface DeniedEvent {
  type: 'denied';
  what: 'step' | 'change';
  goal: GoalId;
  region?: string;
  at: number;
}

export const isDenied = (event: AnyEvent): event is DeniedEvent => event.type === 'denied';

export type TraceEvent =
  | { type: 'opened'; goal: GoalId; root: GoalId; hops: number; taint: Integrity; region?: string; at: number }
  | { type: 'routed'; goal: GoalId; to: HarnessId | null; by?: 'region' | 'words'; candidates: number; rejected: Readonly<Record<string, number>>; at: number }
  | {
      type: 'run';
      harness: HarnessId;
      goal: GoalId;
      status: Outcome['status'];
      reason?: Reason;
      verified?: boolean;
      /** Whether what it wrote stayed: false for a try that was discarded. */
      kept: boolean;
      depth: number;
      facts: number;
      refused: number;
      held: number;
      /** The cap on the integrity of what it wrote, for a harness a model drives. */
      ceiling?: Integrity;
      /** Changes a discarded try made to the world that could not be put back: they stand, and somebody must look. */
      standing?: number;
      calls: number;
      modelCalls: number;
      usd: number;
      ms: number;
      at: number;
    }
  | { type: 'note'; harness: HarnessId; event: string; fields?: Readonly<Record<string, string | number | boolean>>; at: number }
  | CallEvent;
