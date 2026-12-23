// What Fleet says of an account's usage, the same on its card, on the accounts page and in New session (H-14). A figure that is
// over is not said: its window has started again, or the account was out of usage and is back, and nobody has read it since.
//
// Whether an account can take a session on, and until when one that is used up cannot: the rule of the hub's own pick (its
// rules/rotation.ts), so that the page offers a move, and speaks of one, only where there is somewhere to go. Pure.
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { whenText } from './format.ts';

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

// ---- whether it can take a session on
export const hasUsage = (a: AccountInfo, now = Date.now()): boolean => a.status === 'ready' && (!a.depletedUntil || Date.parse(a.depletedUntil) <= now);

/** The other accounts of its computer that a session can go on with now. A cap on an account's sessions is the hub's to know: it says so when it refuses. */
export const canTake = (s: Pick<SessionInfo, 'nodeId' | 'accountId'>, accounts: readonly AccountInfo[], now = Date.now()): AccountInfo[] =>
  accounts.filter((a) => a.nodeId === s.nodeId && a.id !== s.accountId && hasUsage(a, now));

/** What of it is used up: the week, else the five hours. */
const spent = (a: AccountInfo | undefined): { at?: string | null; text?: string | null } => {
  const u = a?.usage;
  return (u?.weekPct ?? 0) >= 100 ? { at: u?.weekResetsAt, text: u?.weekResetsText } : (u?.sessionPct ?? 0) >= 100 ? { at: u?.sessionResetsAt, text: u?.sessionResetsText } : {};
};

/** When a used-up account has usage again, in the owner's own time; '' where nobody said so (`depletedUntil` may be the hour its computer looks again). */
export function usageBack(a: AccountInfo | undefined, now = Date.now()): string {
  const { at } = spent(a);
  return at && Date.parse(at) > now ? whenText(at, new Date(now)) : '';
}

/** What helps a session that is out of usage while no other account can take it on; null while one can. Nothing starts it again by itself (hub fleet/rotation.ts). */
export function stuckOnUsage(s: Pick<SessionInfo, 'nodeId' | 'accountId'>, accounts: readonly AccountInfo[], now = Date.now()): string | null {
  if (canTake(s, accounts, now).length > 0) return null;
  const own = accounts.find((a) => a.id === s.accountId);
  if (own && hasUsage(own, now)) return 'Its account has usage again: tell it to go on.';
  const back = usageBack(own, now);
  return `No other account on its computer has usage left. Add one in Claude accounts, or tell it to go on once its own has some again${back ? ` (${back})` : ''}.`;
}

/** «resets 3am (UTC)», where Claude Code's words of a limit say it («You've hit your limit · resets 3am (UTC)»). With its zone, which is that
 *  computer's: without it an owner in another would wait for the wrong hour. */
const resets = (said: string): string => /\bresets [^()\n]*[^()\s.](?: \([^()\n]+\))?/.exec(said)?.[0] ?? '';

/** «out of usage until 17:40»; in Claude Code's words where Fleet has no hour. `said`: what it said as the limit was hit. */
export function outOfUsage(a: AccountInfo | undefined, said: string | null = a?.depletedReason ?? null, now = Date.now()): string {
  const back = usageBack(a, now), { text } = spent(a);
  return back ? `out of usage until ${back}` : ['out of usage', text ? `resets ${text}` : resets(said ?? '')].filter(Boolean).join(' · ');
}
