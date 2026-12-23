// What Fleet says of an account's usage, the same on its card, on the accounts page and in New session (H-14). A figure that is
// over is not said: its window has started again, or the account was out of usage and is back, and nobody has read it since.
import type { AccountInfo } from '@fleet/protocol';

/**
 * How long each window lasts, in milliseconds: a figure read longer ago is over, also where no time of its reset is known (a check
 * of `/usage` reads only words). Counted from the account's last reading, also where that brought only the other figure: no record
 * says which of the two it brought.
 */
const WEEK = 7 * 24 * 3_600_000, FIVE_HOURS = 5 * 3_600_000;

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
  return { week: live(u?.weekPct, u?.weekResetsAt, WEEK), fiveHours: live(u?.sessionPct, u?.sessionResetsAt, FIVE_HOURS) };
}

/** In one short line: what keeps it from being used, or the fuller of its two limits. */
export function usageLine(a: AccountInfo, now: number): string {
  if (a.status === 'needs-login') return 'needs a login';
  if (a.status === 'depleted') return 'out of usage';
  const { week, fiveHours } = usageNow(a, now);
  if (fiveHours !== null && fiveHours > (week ?? -1)) return `5 h ${Math.round(fiveHours)}% used`;
  return week === null ? 'not measured' : `Week ${Math.round(week)}% used`;
}
