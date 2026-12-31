// How the owner's computers hold up (O-19), pure: what the end of a link counts, how long a typed key took as a count in
// steps, and a day of both as it is answered. Steps and not averages: an average hides the slow keys, and two hubs of a
// release add theirs up. How many keys there were leaves this file only as `few`: how much the owner uses Fleet is theirs alone.
import { z } from '@fleet/plugin-kit';
import { KEY_SLOW_MS, KEYS_FEW, type ComputerDay, type FleetEvent, type HealthDay, type KeysTook, type SessionKeys } from '@fleet/protocol';

/** The steps, in ms: a list of counts holds how many keys took at most each. Never changed: the days that are kept are counts of these. */
export const KEY_MS = [10, 25, 50, 100, 200, 400, 800, 1600, 5000, 30_000] as const;

/** A computer's day as it is kept. */
export const KeptComputer = z.object({ nodeId: z.string(), drops: z.number(), awayMs: z.number() });
export type KeptComputer = z.infer<typeof KeptComputer>;
/** A session's typed keys in a day as they are kept: on each way a count per step of KEY_MS. */
export const KeptKeys = z.object({ sessionId: z.string(), nodeId: z.string(), toComputer: z.array(z.number()), toPage: z.array(z.number()) });
export type KeptKeys = z.infer<typeof KeptKeys>;

/** A computer that is away: since when (ms), and whether a release took it. */
export const Gone = z.object({ at: z.number(), release: z.literal(true).optional() });
export type Gone = z.infer<typeof Gone>;

/** What a link's end, or a computer that is back, counts, and what is noted of it from now on (`gone`; null: nothing). `away`: since when it was, and for how long. */
export interface LinkSaid { gone: Gone | null; drops: 0 | 1; away?: { at: number; ms: number } }

/**
 * What `e` says of a computer's link, `gone` being what was noted of it; null: it is about no link. A link that ends is a
 * drop, unless a release restarts the computer (`update`). So is one the computer replaced while the hub still had it open
 * (`again`): the computer knew that it was cut before the hub did. The hub never saw it go, so it was away for no known time.
 */
export function linkSaid(e: Pick<FleetEvent, 'kind' | 'data'>, gone: Gone | null, now: number): LinkSaid | null {
  if (e.kind === 'node.disconnected') return e.data.update === true ? { gone: { at: now, release: true }, drops: 0 } : { gone: { at: now }, drops: 1 };
  if (e.kind !== 'node.connected') return null;
  return { gone: null, drops: e.data.again === true ? 1 : 0, ...(gone && !gone.release ? { away: { at: gone.at, ms: Math.max(0, now - gone.at) } } : {}) };
}

/** `a` and `b`, step by step. */
export const addSteps = (a: readonly number[], b: readonly number[]): number[] => a.map((n, i) => n + (b[i] ?? 0));
export const NO_KEYS: readonly number[] = KEY_MS.map(() => 0);

/** One key that took `ms`: past the last step it counts in that one. */
export function oneKey(ms: number): number[] {
  const at = KEY_MS.findIndex((step) => ms <= step);
  return NO_KEYS.map((_, i) => (i === (at < 0 ? KEY_MS.length - 1 : at) ? 1 : 0));
}

/** What `counts` say of the keys on one way; null: there was none. */
export function took(counts: readonly number[]): KeysTook | null {
  const all = counts.reduce((n, c) => n + c, 0);
  if (all === 0) return null;
  /** The first step within which that share of them went. */
  const within = (share: number): number => {
    let n = 0;
    return KEY_MS.find((_, i) => { n += counts[i] ?? 0; return n >= share * all; }) ?? KEY_MS[KEY_MS.length - 1];
  };
  const slow = KEY_MS.reduce((n, step, i) => (step > KEY_SLOW_MS ? n + (counts[i] ?? 0) : n), 0);
  return { halfMs: within(0.5), mostMs: within(0.95), slowPct: Math.round((100 * slow) / all), few: all < KEYS_FEW };
}

const slowest = (...ways: Array<KeysTook | null>): number => Math.max(0, ...ways.map((k) => k?.mostMs ?? 0));

/**
 * A day as it is answered: the computers that dropped out most first, then the slowest, and the sessions the slowest first.
 * A computer's keys are those of all its sessions, and the way to the page those of the whole day, the row of the sessions
 * past the most a day holds (`other`) included: neither is lost with a session.
 */
export function healthOf(day: string, computers: readonly KeptComputer[], keys: readonly KeptKeys[]): HealthDay {
  const typed = new Map<string, readonly number[]>();
  for (const k of keys) typed.set(k.nodeId, addSteps(typed.get(k.nodeId) ?? NO_KEYS, k.toComputer));
  const ids = new Set([...computers.map((c) => c.nodeId), ...typed.keys()]);
  const ofComputer = (nodeId: string): ComputerDay => {
    const was = computers.find((c) => c.nodeId === nodeId);
    return { nodeId, drops: was?.drops ?? 0, awaySec: Math.round((was?.awayMs ?? 0) / 1000), toComputer: took(typed.get(nodeId) ?? NO_KEYS) };
  };
  return {
    day, toPage: took(keys.reduce<readonly number[]>((all, k) => addSteps(all, k.toPage), NO_KEYS)),
    computers: [...ids].map(ofComputer).sort((a, b) => b.drops - a.drops || slowest(b.toComputer) - slowest(a.toComputer)),
    sessions: keys.map((k): SessionKeys => ({ sessionId: k.sessionId, nodeId: k.nodeId, toComputer: took(k.toComputer), toPage: took(k.toPage) }))
      .sort((a, b) => slowest(b.toComputer, b.toPage) - slowest(a.toComputer, a.toPage)),
  };
}
