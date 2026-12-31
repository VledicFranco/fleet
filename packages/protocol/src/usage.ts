// How full an account's two windows are now, by what was read of it last: the page says it, and the hub goes by it (its idle/). A figure that is
// over is none: its window has started again, or the account was out of usage and is back, and nobody has read it since. Pure; it imports types alone.
import type { AccountInfo } from './model.ts';

/**
 * How long each window lasts, in milliseconds: a figure read longer ago is over, also where no time of its reset is known (a check
 * of `/usage` reads only words). Counted from the account's last reading, also where that brought only the other figure: no record
 * says which of the two it brought.
 */
export const USAGE_LASTS = { week: 7 * 24 * 3_600_000, fiveHours: 5 * 3_600_000 } as const;

/** How full the week and the five hours are, in percent; null: not known. */
export function usageNow(a: AccountInfo, now: number): { week: number | null; fiveHours: number | null } {
  const u = a.usage, read = Date.parse(u?.observedAt ?? '');
  const live = (pct: number | null | undefined, resets: string | null | undefined, lasts: number) => {
    const end = Date.parse(resets ?? '');
    // Checked after that reset: a node from before `mergeUsage` dropped it leaves the time of the last window beside the new figure.
    const since = u?.source === 'probe' && end <= read;
    // A ready account at 100% was read before it came back: one read there is out of usage (the node's accounts/rules.ts).
    return typeof pct !== 'number' || (end <= now && !since) || read + lasts <= now || (a.status === 'ready' && pct >= 100) ? null : pct;
  };
  return { week: live(u?.weekPct, u?.weekResetsAt, USAGE_LASTS.week), fiveHours: live(u?.sessionPct, u?.sessionResetsAt, USAGE_LASTS.fiveHours) };
}
