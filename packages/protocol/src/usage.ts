// How full an account's two windows are now, by what was read of it last: the page says it, and the hub goes by it (its idle/). A figure that is
// over is none: its window has started again, or the account was out of usage and is back, and nobody has read it since. Pure; it imports types alone.
import type { AccountInfo } from './model.ts';

/**
 * How long each window lasts, in milliseconds: a figure read longer ago is over, also where no time of its reset is known (a check
 * of `/usage` reads only words). Counted from the account's last reading, also where that brought only the other figure: no record
 * says which of the two it brought.
 */
export const USAGE_LASTS = { week: 7 * 24 * 3_600_000, fiveHours: 5 * 3_600_000 } as const;

interface Full { week: number | null; fiveHours: number | null }

/** Each figure as it was read last, where its window still runs as far as anybody knows; null: never read, or over. */
function lastRead(a: AccountInfo, now: number): Full {
  const u = a.usage, read = Date.parse(u?.observedAt ?? '');
  const live = (pct: number | null | undefined, resets: string | null | undefined, lasts: number) => {
    const end = Date.parse(resets ?? '');
    // Checked after that reset: a node from before `mergeUsage` dropped it leaves the time of the last window beside the new figure.
    const since = u?.source === 'probe' && end <= read;
    return typeof pct !== 'number' || (end <= now && !since) || read + lasts <= now ? null : pct;
  };
  return { week: live(u?.weekPct, u?.weekResetsAt, USAGE_LASTS.week), fiveHours: live(u?.sessionPct, u?.sessionResetsAt, USAGE_LASTS.fiveHours) };
}

/** How full the week and the five hours are, in percent; null: not known. */
export function usageNow(a: AccountInfo, now: number): Full {
  const { week, fiveHours } = lastRead(a, now);
  // A ready account at 100% was read before it came back: one read there is out of usage (the node's accounts/rules.ts).
  const said = (pct: number | null) => (a.status === 'ready' && pct !== null && pct >= 100 ? null : pct);
  return { week: said(week), fiveHours: said(fiveHours) };
}

/**
 * Whether it was read as used up last, in a window that is not over as far as anybody knows. A ready account can be: nobody said when it is back, so
 * its computer called it ready after a guessed hour, to try (its accounts/rules.ts). It may well be empty still, so work goes there last.
 */
export function usageSpent(a: AccountInfo, now: number): boolean {
  const { week, fiveHours } = lastRead(a, now);
  return (week ?? 0) >= 100 || (fiveHours ?? 0) >= 100;
}
