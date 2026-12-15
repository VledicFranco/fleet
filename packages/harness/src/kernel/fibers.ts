// Harness library · `kernel/`: the fibers a run uses: a harness's answer lifted into a program, a program run on a
// root fiber of its own with an empty context, and a fiber stopped and waited for (to its end, or for a grace).
import { Effect, type Exit } from 'effect';
import type { HarnessResult, HarnessRun } from '../unit/index.ts';

/**
 * A harness's run as a program: what it answered, lifted when it is a plain value. A promise is not a program: one a
 * harness hands back is a defect of that harness (it would run outside the request's time and the kernel's reach).
 */
export const programOf = (r: HarnessRun): Effect.Effect<HarnessResult, unknown> => {
  if (Effect.isEffect(r)) return r;
  if (typeof (r as { then?: unknown }).then === 'function') return Effect.die(new TypeError('a harness answers a program or a value, never a promise'));
  return Effect.succeed(r);
};

/** How long a stopped harness's fiber is given to end before the kernel goes on without it. */
export const GRACE_MS = 50;

/**
 * A program on a root fiber of its own, started with an empty context, and waited for: it answers how that fiber ended.
 * Captured from inside (`Effect.withFiber`), that fiber shows nothing of whoever waits for it, and nothing it provides
 * reaches the waiter's code. When the wait is stopped, the fiber is stopped: what it forked as a child stops with it,
 * and a backend's call in flight is told (its signal aborts). A harness's program is waited for a short grace at most
 * (`grace`), since a program that made itself uninterruptible would hold the stop forever; the kernel's own program
 * (a child run) is waited for to its end, since its bookkeeping (putting back a discarded try) must be done first.
 */
export const onFiberOfItsOwn = <A, E>(program: Effect.Effect<A, E>, grace?: number): Effect.Effect<Exit.Exit<A, E>> =>
  Effect.callback<Exit.Exit<A, E>>((resume) => {
    const fiber = Effect.runFork(program);
    fiber.addObserver((exit) => resume(Effect.succeed(exit)));
    return stopping(fiber, grace);
  });

/** A running fiber, as much of it as the kernel uses (the door to Effect names no `Fiber`). */
export interface Running<A> {
  addObserver(observer: (exit: Exit.Exit<A, unknown>) => void): unknown;
  interruptUnsafe(): unknown;
}

/** A fiber, stopped, and waited for: to its end, or for `grace` milliseconds at most. */
export const stopping = (fiber: Running<unknown>, grace?: number): Effect.Effect<void> => {
  const ended = Effect.callback<void>((stopped) => {
    fiber.addObserver(() => stopped(Effect.void));
    fiber.interruptUnsafe();
  });
  return grace === undefined ? ended : Effect.timeoutOrElse(ended, { duration: grace, orElse: () => Effect.void });
};

/** What the wait for a harness's program answers when the run's deadline passes first. */
export const OUT_OF_TIME = Symbol('out of time');
