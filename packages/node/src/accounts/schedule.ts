// When an account's usage is read by itself (ADR-047), as pure rules: every quarter of an hour, whatever its sessions do and also while it is
// out of usage; not where nobody is logged in; later and later while the reading fails, but at least once an hour; and not before the time that Claude Code
// was told to wait for, whoever asks.
import type { AccountInfo } from '@fleet/protocol';

/** 15 minutes: a twentieth of the five-hour window, so what the page says is never far behind, for a session of some seconds. */
export const USAGE_CHECK_MS = 15 * 60_000;
/** The longest wait after a failure, and after being told to wait with no time that can be read; the interval itself is never longer (../config.ts). */
export const MOST_WAIT_MS = 60 * 60_000;

/**
 * The last check of an account that this node remembers, also once it started again (state.json): when it ended, how many have failed in a row, whose login it was, and, where the
 * usage page itself was told to ask no more for now, until when, in ms since 1970, and why, in words for whoever asks.
 */
export interface Checked { at: number; failed: number; login: string | null; told?: { until: number; why: string } }

/** When the account is to be read next, in ms since 1970; null: not while it is as it is. 0: it never was, or not under this login. */
export function nextCheck(a: AccountInfo, last: Checked | undefined, everyMs: number, now: number): number | null {
  // A login is the owner's, and one that is not known yet is asked for elsewhere: neither has a panel to read.
  if (a.status === 'needs-login' || a.status === 'unknown') return null;
  if (last && last.login !== (a.email ?? null)) return 0;
  // Of an account that this node remembers no check of, its own record is what is known; a statusline's reading says nothing of when `/usage` was last looked at.
  const at = last?.at ?? (a.usage?.source === 'probe' ? Date.parse(a.usage.observedAt) : 0);
  // Never read, no time that can be read, or the clock was set back since: that time says nothing.
  if (!at || at > now) return 0;
  if (last?.told) return Math.max(at + everyMs, last.told.until);
  const failed = last?.failed ?? 0;
  return at + Math.min(everyMs * 2 ** Math.max(0, failed - 1), MOST_WAIT_MS);
}

/** Why its usage page is asked by nobody now, or null: it was told to wait, under this login, and that time is still to come. */
export function stillToldToWait(a: AccountInfo, last: Checked | undefined, now: number): string | null {
  return last?.told && last.login === (a.email ?? null) && last.at <= now && now < last.told.until ? last.told.why : null;
}

/** The accounts whose time has come, the one that has waited longest first. */
export function dueForCheck(accounts: readonly AccountInfo[], last: ReadonlyMap<string, Checked>, everyMs: number, now = Date.now()): string[] {
  return accounts.map((a) => ({ id: a.id, at: nextCheck(a, last.get(a.id), everyMs, now) }))
    .filter((x): x is { id: string; at: number } => x.at !== null && x.at <= now)
    .sort((x, y) => x.at - y.at).map((x) => x.id);
}
