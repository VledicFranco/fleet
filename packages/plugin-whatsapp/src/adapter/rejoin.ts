// What the end of a connection means, pure: try again and when, start over with a new code, or stop and say why. The
// numbers are WhatsApp's own.
import type { Why } from '../wire.ts';

export interface Ended {
  status: number | undefined;
  /** The phone has accepted this device. */
  linked: boolean;
  /** This connection had shown a code. */
  shown: boolean;
  /** Connections that failed in a row, this one included; and codes' rounds nobody took. */
  fails: number; rounds: number;
}
/** `again`: the same keys, after so many milliseconds. `fresh`: new keys and a new code. */
export type Next = { again: number } | { fresh: number } | { stop: Why };

const RESTART = 515;
/** The phone removed the device, or WhatsApp no longer knows it: its keys are dead. */
const LOGGED_OUT = new Set([401, 403, 406]);
const LIMITED = 402, REPLACED = 440;
/** The client is too old, or said something WhatsApp does not take. */
const OUTDATED = new Set([405, 409, 411]);

const FIRST_MS = 2000, MOST_MS = 5 * 60_000;
/** A code nobody scans is renewed for about eight minutes, not for ever: each round is a new device at WhatsApp's door. */
const ROUNDS = 3;
const TRIES_UNLINKED = 3;

const backoff = (fails: number, chance: number): number =>
  Math.round(Math.min(MOST_MS, FIRST_MS * 2 ** Math.min(20, Math.max(0, fails - 1))) * (0.8 + chance * 0.4));

/** `chance`: from 0 to 1, so that many do not all come back at once. */
export function afterEnd(e: Ended, chance: number): Next {
  const { status } = e;
  if (status === LIMITED) return { stop: 'limited' };
  if (status !== undefined && OUTDATED.has(status)) return { stop: 'outdated' };
  if (e.linked) {
    // Asked for right after a phone accepts it. More than that in a row is trouble, and waits like any other.
    if (status === RESTART && e.fails <= 3) return { again: 0 };
    if (status !== undefined && LOGGED_OUT.has(status)) return { stop: 'logged-out' };
    if (status === REPLACED) return { stop: 'replaced' };
    return { again: backoff(e.fails, chance) };
  }
  if (e.shown) return e.rounds < ROUNDS ? { fresh: 0 } : { stop: 'unscanned' };
  return e.fails < TRIES_UNLINKED ? { fresh: backoff(e.fails, chance) } : { stop: 'unreachable' };
}
