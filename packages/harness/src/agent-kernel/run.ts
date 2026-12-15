// Agent kernel · where a program meets code written with promises. A turn's program fails only with its own closed
// failures, which its caller has already folded into the value it answers; what is left is a defect (a port threw).
// `runPromise` rejects with that very exception, as the `async` code before it did, so a caller's `catch` and a test's
// `assert.rejects` read what they always read, not Effect's wrapper.
import { Cause, Effect, Exit, Result } from 'effect';
import { type ToolStep, Steps } from './services.ts';

export async function runPromise<A>(program: Effect.Effect<A>): Promise<A> {
  const exit = await Effect.runPromiseExit(program);
  if (Exit.isSuccess(exit)) return exit.value;
  const defect = Cause.findDefect(exit.cause);
  throw Result.isSuccess(defect) ? defect.success : Cause.squash(exit.cause);
}

/** A step for the turn's listener, if it has one; whatever the listener does, the turn goes on. */
export const reportStep = (step: ToolStep): Effect.Effect<void> =>
  Effect.gen(function* () {
    const listener = yield* Steps;
    if (!listener) return;
    try {
      listener(step);
    } catch {
      // a listener's failure is the listener's: the turn never depends on it
    }
  });

/** What a call answered, or what it threw. */
export type Attempt<A> = { ok: true; value: A } | { ok: false; error: unknown };

/** A port's call as the `try`/`catch` it stands for: what it answered, or what it threw (before any promise too). */
export const attempt = <A>(call: () => Promise<A> | A): Effect.Effect<Attempt<A>> =>
  Effect.promise(async () => {
    try {
      return { ok: true as const, value: await call() };
    } catch (error) {
      return { ok: false as const, error };
    }
  });
