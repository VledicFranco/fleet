// Agent kernel · the model plane: one request to a model backend, retried inside the turn's budget, and moved once to a
// second model when the first is out of capacity. The mechanism is here; when to retry and when to move are the caller's
// policy, two pure functions it passes in.
//
// A backend is a service: one `call` that answers or fails with `ModelDown`. A provider is one implementation
// of it, given to the turn as a layer, so a turn never names the provider it runs on; a backend that wraps another (a
// recorder, a cache, a second provider) is a layer over that one.
import { Context, Data, Effect, Result } from 'effect';
import { Budget, Clock, Halted } from './services.ts';

/** How a model call failed, as its backend saw it: a status the provider answered, its own timeout, or no connection. */
export type ModelFailure = { ok: false; error: 'http' | 'timeout' | 'network'; status?: number; retryAfterMs?: number };
/** A backend's answer as a plain union, for one written with promises (`backendOf`). */
export type ModelCall = { ok: true; answer: unknown } | ModelFailure;

/** A model call that did not answer. The failure is data: the plane's policy reads it, a log carries its closed words. */
export class ModelDown extends Data.TaggedError('ModelDown')<{ readonly failure: ModelFailure }> {}

/** Where in the turn a call sits: its round, which attempt of it, and why it goes to the second model when it does. */
export interface CallAt<Reason extends string = string> {
  round: number;
  attempt: number;
  fallback?: Reason;
}

export interface ModelBackend<Req, Reason extends string = string> {
  /** One request that gives up after `timeoutMs`. Never throws for a provider's failure: it fails with `ModelDown`. */
  call(req: Req, timeoutMs: number, at: CallAt<Reason>): Effect.Effect<unknown, ModelDown>;
}

/** The key a turn asks its backend by. One per request type: a business declares its own once, with its key. */
export const modelBackend = <Req, Reason extends string = string>(key: string): Context.Service<ModelBackend<Req, Reason>, ModelBackend<Req, Reason>> =>
  Context.Service<ModelBackend<Req, Reason>>(key);

/** A backend from a promise that answers the plain union (how a `fetch` adapter is written). */
export const backendOf = <Req, Reason extends string = string>(call: (req: Req, timeoutMs: number, at: CallAt<Reason>) => Promise<ModelCall>): ModelBackend<Req, Reason> => ({
  call: (req, timeoutMs, at) =>
    Effect.flatMap(
      // `Promise.resolve`: a port that answers the union itself, with no promise, is taken as `await` takes it
      Effect.promise(() => Promise.resolve(call(req, timeoutMs, at))),
      (res) => (res.ok ? Effect.succeed(res.answer) : Effect.fail(new ModelDown({ failure: res }))),
    ),
});

export type RetryDecision<Why extends string = string> = { retry: true; waitMs: number; timeoutMs: number } | { retry: false; reason: Why };
export type FallbackDecision<Reason extends string = string, Why extends string = string> = { fallback: true; to: string; reason: Reason; timeoutMs: number } | { fallback: false; why: Why };

/** The caller's policy and what it wants to hear of the plane's work (its own log lines and counts). */
export interface ModelPlaneConfig<Req extends { model: string }, Reason extends string = string> {
  /** The model the turn starts on. */
  model: string;
  /** No call starts with less than this left of the budget. */
  minCallMs: number;
  /** Whether a failed call is made again: `attempt` is how many calls of this request were made; `remainingMs` what is left. */
  retry(failure: ModelFailure, attempt: number, remainingMs: number, random: () => number): RetryDecision;
  /** Whether a request the first model gave up on goes once to a second one. */
  fallback(failure: ModelFailure, c: { model: string; halted: boolean; remainingMs: number }): FallbackDecision<Reason>;
  /** A call failed: with what, and what the plane does next. `second`: it was the second model's one try. */
  onFailure?(e: { failure: ModelFailure; round: number; attempt: number; decision: RetryDecision; second?: string }): void;
  /** A call is being made again. */
  onRetry?(): void;
  /** The request is about to go to the second model. */
  onMoving?(e: { from: string; to: string; reason: Reason; round: number }): void;
  /** The second model answered: the rest of the turn is its. */
  onMoved?(e: { from: string; to: string; reason: Reason; round: number }): void;
  /** The request as it is sent: the caller's own, with only `model` replaced when the turn moved. */
  backend: Context.Service<ModelBackend<Req, Reason>, ModelBackend<Req, Reason>>;
}

/** One turn's model plane: `call` sends a round's request, `model()` is where the turn's calls go now, `moved()` why. */
export interface ModelPlane<Req, Reason extends string = string> {
  call(req: Req, round: number, timeoutMs: number): Effect.Effect<unknown, ModelDown, Budget | ModelBackend<Req, Reason>>;
  model(): string;
  moved(): Reason | undefined;
}

/**
 * A turn's model plane. It keeps which model the turn is on: once the second model answers, every later call goes to it.
 * Every attempt of a request sends the identical request; the second model gets it with only `model` replaced.
 */
export function modelPlane<Req extends { model: string }, Reason extends string = string>(config: ModelPlaneConfig<Req, Reason>): ModelPlane<Req, Reason> {
  let model = config.model;
  let moved: Reason | undefined;

  const attemptCall = (req: Req, round: number, attempt: number, timeoutMs: number): Effect.Effect<unknown, ModelDown, Budget | ModelBackend<Req, Reason>> =>
    Effect.gen(function* () {
      const backend = yield* config.backend;
      const clock = yield* Clock;
      const budget = yield* Budget;
      const res = yield* Effect.result(backend.call(req, timeoutMs, { round, attempt, ...(moved ? { fallback: moved } : {}) }));
      if (Result.isSuccess(res)) return res.success;
      const down = res.failure;
      const decision = config.retry(down.failure, attempt, budget.deadline - clock.now(), clock.random);
      config.onFailure?.({ failure: down.failure, round, attempt, decision });
      if (!decision.retry) return yield* down;
      yield* Effect.promise(() => Promise.resolve(clock.sleep(decision.waitMs)));
      const next = Math.min(decision.timeoutMs, budget.deadline - clock.now());
      // the wait overran the budget
      if (next < config.minCallMs) return yield* down;
      config.onRetry?.();
      return yield* attemptCall(req, round, attempt + 1, next);
    });

  return {
    model: () => model,
    moved: () => moved,
    call: (req, round, timeoutMs) =>
      Effect.catchTag(attemptCall(req, round, 1, timeoutMs), 'ModelDown', (down) =>
        Effect.gen(function* () {
          if (moved) return yield* down;
          const backend = yield* config.backend;
          const clock = yield* Clock;
          const budget = yield* Budget;
          const halted = yield* Halted;
          const f = config.fallback(down.failure, { model, halted: halted() === true, remainingMs: budget.deadline - clock.now() });
          if (!f.fallback) return yield* down;
          const move = { from: model, to: f.to, reason: f.reason, round };
          config.onMoving?.(move);
          const second = yield* Effect.result(backend.call({ ...req, model: f.to }, f.timeoutMs, { round, attempt: 1, fallback: f.reason }));
          if (Result.isFailure(second)) {
            config.onFailure?.({ failure: second.failure.failure, round, attempt: 1, decision: { retry: false, reason: 'second_model' }, second: f.to });
            // the turn fails for what the first model answered (no capacity), whatever the second said
            return yield* down;
          }
          config.onMoved?.(move);
          model = f.to;
          moved = f.reason;
          return second.success;
        }),
      ),
  };
}
