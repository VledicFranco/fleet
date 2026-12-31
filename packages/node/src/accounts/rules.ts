// What an account's status is (RFC §4.6, P-3, P-5), as pure functions: after `claude auth status`, after a usage
// reading (statusline, /usage probe), after a limit notice, and when its reset time has passed. An account is depleted
// at 100 % until its reset, and comes back on a probe that shows headroom or when the reset passes. One whose plan Claude Code
// refuses (ended or unpaid) is depleted too, with no time at which that ends: a check that reads figures ends it, or a turn that goes through.
import { accountRefused, planRefused, type AccountInfo, type AccountStatus, type Usage } from '@fleet/protocol';
import { depletedUntil, isExhausted, mergeUsage } from '@fleet/claude';

export type AccountEvent = { kind: 'account.depleted' | 'account.recovered' | 'account.login.changed'; data: Record<string, unknown> };

/** Why an account is depleted that its own figures had used up; any other reason is a notice's words. */
const SPENT = 'usage at 100%';

/**
 * The account as somebody else's login: the figures read before are gone. One out of usage stays so until it is read again, at the next look, for a notice
 * may just have said so; that reading decides, whatever words the login before was stopped with. One that was logged out in between begins as any new login,
 * and so does one whose plan was refused: that was the other login's plan, and nothing but a turn may tell of this one's.
 */
export const underNewLogin = (a: AccountInfo): AccountInfo => ({ ...a, usage: null, ...(a.status === 'depleted' && !accountRefused(a) ? { depletedReason: SPENT } : { status: a.status === 'depleted' ? 'ready' : a.status, depletedUntil: null, depletedReason: null }) });

/** After `claude auth status`: logged out is needs-login; a first or renewed login is ready, or depleted if spent, stopped until later or refused for its plan (the same login says nothing of what was paid). */
export function statusAfterAuth(a: AccountInfo, loggedIn: boolean, now = Date.now()): AccountStatus {
  if (!loggedIn) return 'needs-login';
  if (a.status === 'needs-login' || a.status === 'unknown') return isExhausted(a.usage) || planRefused(a.depletedReason) || Date.parse(a.depletedUntil ?? '') > now ? 'depleted' : 'ready';
  return a.status;
}

/**
 * Whom an account is logged in as after `claude auth status`, and the event where that is somebody else than before: its sessions go on under that login.
 * Logged out, or logged in with no address told, the one it had stays: the next one told can be another. Only addresses are compared: the same one under
 * another organization is not noticed (ADR-036).
 */
export function loginAfterAuth(a: AccountInfo, now: { loggedIn: boolean; email: string | null }): { email: string | null; event: AccountEvent | null } {
  const known = a.email || null, email = (now.loggedIn && now.email) || known;
  return { email, event: known && email !== known ? { kind: 'account.login.changed', data: { from: known, email } } : null };
}

/**
 * A new usage reading: merged into what was known; it may deplete the account, or (a probe) recover it. `routine`: a probe nobody asked for (ADR-047). It
 * recovers only an account whose own figures said it was used up: one that Claude Code's notice stopped below 100% may be at a limit no figure is
 * about (a model's own), and would be sent work, stopped and brought back every quarter of an hour. That one waits for its reset time, or for the owner.
 * One whose plan was refused any probe brings back, for nothing else is to be waited for; read as used up it is out of usage from then on, until its reset.
 */
export function afterUsage(a: AccountInfo, u: Usage, now = new Date(), routine = false): { account: AccountInfo; event: AccountEvent | null } {
  const usage = mergeUsage(a.usage, u);
  if (usage === a.usage) return { account: a, event: null }; // older than what is known
  let { status, depletedUntil: until, depletedReason } = a;
  let event: AccountEvent | null = null;
  const refused = planRefused(depletedReason);
  if (isExhausted(usage)) {
    // Read again and still used up: where nobody said when it ends, the hour that is guessed begins anew, or it would be called ready in between.
    if (status === 'depleted' && u.source === 'probe' && !refused) until = depletedUntil(usage, now);
    else if (status !== 'depleted' || (u.source === 'probe' && refused)) {
      status = 'depleted';
      until = depletedUntil(usage, now);
      depletedReason = SPENT;
      event = { kind: 'account.depleted', data: { reason: depletedReason, until } };
    }
  } else if (status === 'depleted' && u.source === 'probe' && (!routine || refused || depletedReason === SPENT || isExhausted(a.usage))) {
    status = 'ready'; until = null; depletedReason = null;
    event = { kind: 'account.recovered', data: { reason: 'probe shows headroom' } };
  } else if (status !== 'ready' && !refused && isExhausted(a.usage)) {
    // A statusline draws usage left over the figures that had it used up: they are gone, that it was them is kept, for the next check to bring it back.
    // Also while it is seen logged out: the login that follows leaves it depleted until its hour (statusAfterAuth).
    depletedReason = SPENT;
  }
  return { account: { ...a, usage, status, depletedUntil: until, depletedReason }, event };
}

/** A limit notice from a session on this account: depleted until the reset its usage names (or an hour). A refused plan names no end, and none is made up. */
export function afterLimit(a: AccountInfo, message: string, now = new Date()): AccountInfo {
  return { ...a, status: 'depleted', depletedUntil: planRefused(message) ? null : depletedUntil(a.usage, now), depletedReason: message };
}

/** A turn that began after its plan was refused went through: it is paid for again. Any other account is as it was. */
export function afterTurn(a: AccountInfo): { account: AccountInfo; event: AccountEvent | null } {
  if (!accountRefused(a)) return { account: a, event: null };
  return { account: { ...a, status: 'ready', depletedUntil: null, depletedReason: null }, event: { kind: 'account.recovered', data: { reason: 'a turn went through' } } };
}

/** Whether the hour a depleted account is to be back at is only a guess: its own figures had it used up, and no reset that was told says when that ends. */
export function guessedEnd(a: AccountInfo): boolean {
  const told = (resets?: string | null) => Math.abs(Date.parse(resets ?? '') - Date.parse(a.depletedUntil ?? '')) < 60_000; // (a statusline tells it anew, a second apart)
  return a.status === 'depleted' && (a.depletedReason === SPENT || isExhausted(a.usage)) && !told(a.usage?.weekResetsAt) && !told(a.usage?.sessionResetsAt);
}

/** A depleted account whose reset time has passed is ready again. */
export function resetPassed(a: AccountInfo, now = Date.now()): boolean {
  return a.status === 'depleted' && Boolean(a.depletedUntil) && Date.parse(a.depletedUntil!) <= now;
}
