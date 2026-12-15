// Agent kernel · what every turn needs whatever its tools are: a clock, a log, a budget, the person's stop and a listener
// for its steps. Each is a service of the turn's context: a program asks for it by its key, and whoever runs
// the program provides it in a layer. The clock, the stop and the listener have defaults, so a program that never
// provides them runs on the real clock, is never stopped and reports to nobody; the log and the budget must be given.
import { Context, Layer } from 'effect';

/**
 * Where a turn reports what happened: one call per event. An `error` line from a catch passes the caught exception as
 * `err`, which the logger behind it sends to error tracking by type and stack, never by message.
 */
export type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>, err?: unknown) => void;

/** The turn's time and chance: `sleep` is the wait before a retry and `random` its jitter (ports, so a test neither waits nor varies). */
export interface ClockShape {
  now(): number;
  sleep(ms: number): Promise<void>;
  random(): number;
}
export const systemClock: ClockShape = {
  now: () => Date.now(),
  sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  random: () => Math.random(),
};
export const Clock = Context.Reference<ClockShape>('agent-kernel/Clock', { defaultValue: () => systemClock });

export class Log extends Context.Service<Log, LogFn>()('agent-kernel/Log') {}

/** Epoch ms after which no new model call starts: the wall-clock budget of whatever runs the turn. */
export interface BudgetShape {
  readonly deadline: number;
}
export class Budget extends Context.Service<Budget, BudgetShape>()('agent-kernel/Budget') {}

/** Whether the person stopped waiting. From then on no tool that writes starts (a guard reads it); unset: never. */
export const Halted = Context.Reference<() => boolean>('agent-kernel/Halted', { defaultValue: () => () => false });

/** One tool call as a streaming front end hears it: when it starts and when it comes back. Counts and a name only. */
export interface ToolStep {
  n: number;
  tool: string;
  phase: 'start' | 'done';
  ms?: number;
  failed?: true;
}
/** The listener for a turn's steps. Called inline and guarded by `reportStep`: one that throws never breaks the turn. */
export const Steps = Context.Reference<((step: ToolStep) => void) | null>('agent-kernel/Steps', { defaultValue: () => null });

/** What a turn's runner hands the kernel, as plain values: the layer below builds the services from it. */
export interface KernelDeps {
  log: LogFn;
  deadline: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  halted?: () => boolean;
  onStep?: (step: ToolStep) => void;
}

/**
 * The kernel's services from plain values: what is unset is its default (the real clock, never stopped, no listener),
 * set here and not left out. A layer merges into the context it is provided in, so a key it left out would show an
 * enclosing run's: a turn run inside another would stop on that one's stop check and tell its listener its steps.
 */
export function kernelLayer(deps: KernelDeps): Layer.Layer<Log | Budget> {
  const clock: ClockShape = { now: deps.now ?? systemClock.now, sleep: deps.sleep ?? systemClock.sleep, random: deps.random ?? systemClock.random };
  const context = Context.make(Log, deps.log).pipe(
    Context.add(Budget, { deadline: deps.deadline }),
    Context.add(Clock, clock),
    Context.add(Halted, deps.halted ?? (() => false)),
    Context.add(Steps, deps.onStep ?? null),
  );
  return Layer.succeedContext(context);
}
