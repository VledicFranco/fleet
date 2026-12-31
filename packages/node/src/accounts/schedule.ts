// When an account's usage is read by itself (ADR-047), as pure rules: every quarter of an hour, whatever its sessions do and also while it is
// out of usage; not where nobody is logged in; later and later while the reading fails, but at least once an hour.
import type { AccountInfo } from '@fleet/protocol';

/** 15 minutes: a twentieth of the five-hour window, so what the page says is never far behind, for a session of some seconds. */
export const USAGE_CHECK_MS = 15 * 60_000;
/** The longest wait after a failure; the interval itself is never longer (../config.ts). */
const MOST_WAIT_MS = 60 * 60_000;

/** The last check of an account that this node remembers: when it ended, how many have failed in a row, and whose login it was. */
export interface Checked { at: number; failed: number; login: string | null }

/** When the account is to be read next, in ms since 1970; null: not while it is as it is. 0: it never was, or not under this login. */
export function nextCheck(a: AccountInfo, last: Checked | undefined, everyMs: number, now: number): number | null {
  // A login is the owner's, and one that is not known yet is asked for elsewhere: neither has a panel to read.
  if (a.status === 'needs-login' || a.status === 'unknown') return null;
  if (last && last.login !== (a.email ?? null)) return 0;
  // After a restart what is known is the account's own record; a statusline's reading says nothing of when `/usage` was last looked at.
  const at = last?.at ?? (a.usage?.source === 'probe' ? Date.parse(a.usage.observedAt) : 0);
  // Never read, no time that can be read, or the clock was set back since: that time says nothing.
  if (!at || at > now) return 0;
  const failed = last?.failed ?? 0;
  return at + Math.min(everyMs * 2 ** Math.max(0, failed - 1), MOST_WAIT_MS);
}

/** The accounts whose time has come, the one that has waited longest first. */
export function dueForCheck(accounts: readonly AccountInfo[], last: ReadonlyMap<string, Checked>, everyMs: number, now = Date.now()): string[] {
  return accounts.map((a) => ({ id: a.id, at: nextCheck(a, last.get(a.id), everyMs, now) }))
    .filter((x): x is { id: string; at: number } => x.at !== null && x.at <= now)
    .sort((x, y) => x.at - y.at).map((x) => x.id);
}
