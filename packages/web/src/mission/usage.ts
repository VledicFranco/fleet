// What an account's card says of its usage, the same at every distance (H-14). A figure that is over is not said: its window
// has started again, or the account was out of usage and is back, and nobody has read its usage since.
import type { AccountInfo } from '@fleet/protocol';

/** How full the week and the five hours are, in percent; null: not known. */
export function usageNow(a: AccountInfo, now: number): { week: number | null; fiveHours: number | null } {
  // A ready account at 100% was read before it came back: one read there is out of usage (the node's accounts/rules.ts).
  const live = (pct: number | null | undefined, resets: string | null | undefined) =>
    (typeof pct !== 'number' || (resets && Date.parse(resets) <= now) || (a.status === 'ready' && pct >= 100) ? null : pct);
  return { week: live(a.usage?.weekPct, a.usage?.weekResetsAt), fiveHours: live(a.usage?.sessionPct, a.usage?.sessionResetsAt) };
}

/** In one short line: what keeps it from being used, or the fuller of its two limits. */
export function usageLine(a: AccountInfo, now: number): string {
  if (a.status === 'needs-login') return 'needs a login';
  if (a.status === 'depleted') return 'out of usage';
  const { week, fiveHours } = usageNow(a, now);
  if (fiveHours !== null && fiveHours > (week ?? -1)) return `5 h ${Math.round(fiveHours)}% used`;
  return week === null ? 'not measured' : `Week ${Math.round(week)}% used`;
}
