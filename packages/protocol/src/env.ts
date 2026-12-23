// The one reader of a number in a process's environment (docs/spec.md «Configuration»), for the hub, the node and the keeper. A
// bare Number() makes a typo NaN, and every comparison with NaN is false: what it was to limit is then off, and nothing says so.

/** What the number may be. `max` left out: no bound. `unit`: what it counts, for the words about a wrong one. */
export interface NumberRule { min: number; max?: number; whole?: boolean; unit?: string }

/**
 * The number `env[name]` holds, or undefined where it is unset, blank or breaks the rule. Only of one that breaks it `wrong` is told,
 * as in «X=8x is not a whole number from 1 to 10»: what holds in its place, a default or a stop, is the caller's to say and to do.
 */
export function numberEnv(env: Readonly<Record<string, string | undefined>>, name: string, rule: NumberRule, wrong: (what: string) => void): number | undefined {
  const raw = env[name]?.trim();
  if (!raw) return undefined;
  const { min, max = Infinity, whole, unit } = rule;
  const n = Number(raw);
  if (Number.isFinite(n) && n >= min && n <= max && (!whole || Number.isInteger(n))) return n;
  wrong(`${name}=${raw} is not a ${whole ? 'whole ' : ''}number${unit ? ` of ${unit}` : ''}${max === Infinity ? `, ${min} or more` : ` from ${min} to ${max}`}`);
  return undefined;
}
