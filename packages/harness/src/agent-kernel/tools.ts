// Agent kernel · a turn's one extension seam: the tool family. A family owns a closed set of tool names and runs a call
// to one of them against the turn's state: it checks its own gate, reads through its ports, records what it must and
// answers the `tool_result` the model reads. The loop knows no family by name: it asks the list which family owns a
// call. Adding a family is one file and one line in the caller's list; a different business brings a different list.
//
// A family's ports are services of the turn's context: it names the ones it must have (`needs`) and the ones
// a channel may lack (`uses`), and gets them as plain values when a call runs. What it does not name it cannot reach.
// Generic in the state `S`: nothing here names a business.
import { Context, Effect, Option } from 'effect';

/** One `tool_use` block of the model's answer. */
export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

/**
 * What a family answers for one call: the `tool_result`'s content, and whether the model reads it as an error. `outcome`
 * is how the call ended, for the turn's counts (never for the model): `ok`, `invalid` (the model's input was refused),
 * `refused` (a gate or a missing port: nothing ran) or `failed` (the tool ran and threw).
 */
export interface ToolRun {
  content: string;
  isError: boolean;
  outcome: ToolOutcome;
  /**
   * What the call read that someone outside wrote, in the caller's closed word (`mail`, `drive`…), when it read any: a
   * family says it, and the loop labels the turn with it. A family never writes the turn's labels itself.
   */
  read?: string;
}

export const TOOL_OUTCOMES = ['ok', 'invalid', 'refused', 'failed'] as const;
export type ToolOutcome = (typeof TOOL_OUTCOMES)[number];

export interface ToolFamily<S, R = never> {
  /** The family's name in logs and counts: a closed word, `^[a-z_]{1,24}$`. */
  readonly key: string;
  /** The ports it reads through, by the name it gives each: what a wiring check or a diagram reads. */
  readonly ports: { readonly needs: readonly string[]; readonly uses: readonly string[] };
  /** Whether this family runs the tool. Families own disjoint names; the catch-all goes last. */
  owns(name: string): boolean;
  /** Never fails: every way a call ends is a `ToolRun`. */
  run(call: ToolCall, s: S): Effect.Effect<ToolRun, never, R>;
}

// biome-ignore lint/suspicious/noExplicitAny: a table of service keys of any identifier and shape; each is read back by its own type below
type Keys = Record<string, Context.Key<any, any>>;
type Needed<P extends Keys> = { readonly [K in keyof P]: Context.Service.Shape<P[K]> };
type Used<P extends Keys> = { readonly [K in keyof P]: Context.Service.Shape<P[K]> | undefined };
type Ids<P extends Keys> = Context.Service.Identifier<P[keyof P]>;
// biome-ignore lint/complexity/noBannedTypes: the empty table of ports, as a family with none declares it
type NoPorts = {};

/**
 * A family written as a function of the ports it names. `needs` are asked of the context (the turn does not start
 * without them); `uses` are looked up when the call runs, and one the channel lacks arrives `undefined`, for the family
 * to say so in its own words. With a type guard as `owns`, `run` receives the name already narrowed to the family's own
 * (the loop only runs a family on a call it owns, which is what makes that sound).
 */
export function family<S, N extends string, Nd extends Keys = NoPorts, Us extends Keys = NoPorts>(f: {
  key: string;
  owns(name: string): name is N;
  needs?: Nd;
  uses?: Us;
  run(call: ToolCall & { name: N }, s: S, ports: Needed<Nd> & Used<Us>): Promise<ToolRun> | ToolRun;
}): ToolFamily<S, Ids<Nd>>;
export function family<S, Nd extends Keys = NoPorts, Us extends Keys = NoPorts>(f: {
  key: string;
  owns(name: string): boolean;
  needs?: Nd;
  uses?: Us;
  run(call: ToolCall, s: S, ports: Needed<Nd> & Used<Us>): Promise<ToolRun> | ToolRun;
}): ToolFamily<S, Ids<Nd>>;
export function family<S>(f: {
  key: string;
  owns(name: string): boolean;
  needs?: Keys;
  uses?: Keys;
  run(call: ToolCall, s: S, ports: Record<string, unknown>): Promise<ToolRun> | ToolRun;
}): ToolFamily<S, unknown> {
  const needs = Object.entries(f.needs ?? {});
  const uses = Object.entries(f.uses ?? {});
  return {
    key: f.key,
    ports: { needs: needs.map(([name]) => name), uses: uses.map(([name]) => name) },
    owns: (name) => f.owns(name),
    // the keys are read from a table, so what the effect requires is said by the overloads: the identifiers of `needs`
    run: (call, s) =>
      Effect.gen(function* () {
        const ports: Record<string, unknown> = {};
        for (const [name, key] of needs) ports[name] = yield* key;
        for (const [name, key] of uses) ports[name] = Option.getOrUndefined(yield* Effect.serviceOption(key));
        return yield* Effect.promise(async () => f.run(call, s, ports));
      }),
  };
}

/** Two families' names as one guard, for a family that runs both. */
export const either =
  <A extends string, B extends string>(a: (name: string) => name is A, b: (name: string) => name is B) =>
  (name: string): name is A | B =>
    a(name) || b(name);

/** The family that runs a tool: the first that owns its name. */
export function familyFor<S, R>(families: readonly ToolFamily<S, R>[], name: string): ToolFamily<S, R> | undefined {
  return families.find((f) => f.owns(name));
}

/** A run that says what it read of someone else's (`ToolRun.read`); with none, the run as it is. */
export const reading = (run: ToolRun, read: string | null | undefined): ToolRun => (read ? { ...run, read } : run);

/** The four ways a call ends, as a family returns them. */
export const ran = (content: string): ToolRun => ({ content, isError: false, outcome: 'ok' });
export const invalid = (content: string): ToolRun => ({ content, isError: true, outcome: 'invalid' });
export const refused = (content: string): ToolRun => ({ content, isError: true, outcome: 'refused' });
export const failed = (content: string): ToolRun => ({ content, isError: true, outcome: 'failed' });
