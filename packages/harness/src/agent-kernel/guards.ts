// Agent kernel · what stands between a tool call and its family: a table of guards. Each guard reads the call and
// answers a verdict (the call ends here, with this `tool_result`) or nothing (ask the next). The loop asks them in
// order and runs the family only when none answered. A new rule (a limit, a switch, a gate) is one row of the caller's
// table, never a branch in its loop.
import { Effect } from 'effect';
import type { ToolRun } from './tools.ts';

/** A guard's verdict: what the model reads, and whether the call is one of the turn's counted calls (unset: it is). */
export interface GuardVerdict {
  run: ToolRun;
  counted?: boolean;
}

export interface ToolGuard<C, R = never> {
  /** The guard's name: a closed word, for whoever reads the table. */
  readonly key: string;
  /** A verdict ends the call; `null` passes it to the next guard. Never fails. */
  check(c: C): Effect.Effect<GuardVerdict | null, never, R>;
}

/** A guard that decides without waiting or asking the context for anything. */
export const guard = <C>(key: string, check: (c: C) => GuardVerdict | null): ToolGuard<C> => ({ key, check: (c) => Effect.sync(() => check(c)) });

/** The first verdict of the table, with the guard that gave it; `null` when every guard passed the call. */
export const firstVerdict = <C, R>(guards: readonly ToolGuard<C, R>[], c: C): Effect.Effect<(GuardVerdict & { guard: string }) | null, never, R> =>
  Effect.gen(function* () {
    for (const g of guards) {
      const verdict = yield* g.check(c);
      if (verdict) return { ...verdict, guard: g.key };
    }
    return null;
  });
