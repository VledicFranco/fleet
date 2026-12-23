// What Fleet says of an account's usage, the same on its card, on the accounts page and in New session (H-14). A figure that is
// over is not said: its window has started again, or the account was out of usage and is back, and nobody has read it since.
//
// Whether an account can take a session on (the rule of the hub's own pick, its rules/rotation.ts, so that the page offers a
// move only where there is somewhere to go), until when one that is used up cannot, and what helps a session that is out of
// usage while no other can take it on. A guess is never told as known. Pure.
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

const others = (s: Pick<SessionInfo, 'nodeId' | 'accountId'>, accounts: readonly AccountInfo[]) => accounts.filter((a) => a.nodeId === s.nodeId && a.id !== s.accountId);

/** The other accounts of its computer that a session can go on with now. A cap on an account's sessions is the hub's to know: it says so when it refuses. */
export const canTake = (s: Pick<SessionInfo, 'nodeId' | 'accountId'>, accounts: readonly AccountInfo[], now = Date.now()): AccountInfo[] =>
  others(s, accounts).filter((a) => hasUsage(a, now));

/** What of it was used up when it was last read, each with its end: the hour, or only Claude Code's words for it. */
function spent(a: AccountInfo | undefined): Array<{ of: 'week' | 'hours'; at: number | null; text?: string | null }> {
  const u = a?.usage, at = (iso: string | null | undefined) => (iso ? Date.parse(iso) : null);
  return [
    ...((u?.weekPct ?? 0) >= 100 ? [{ of: 'week' as const, at: at(u?.weekResetsAt), text: u?.weekResetsText }] : []),
    ...((u?.sessionPct ?? 0) >= 100 ? [{ of: 'hours' as const, at: at(u?.sessionResetsAt), text: u?.sessionResetsText }] : []),
  ];
}

/** Of what is still used up, what ends last, as its computer counts it (@fleet/claude, depletedUntil); the week where an hour is missing. */
function last(a: AccountInfo | undefined, now: number) {
  const [one, two] = spent(a).filter((x) => x.at === null || x.at > now);
  return one?.at != null && two?.at != null && two.at > one.at ? two : one;
}

/** When a used-up account has usage again, in the owner's own time; '' where nobody said so (`depletedUntil` may be the hour its computer looks again). */
export function usageBack(a: AccountInfo | undefined, now = Date.now()): string {
  const at = last(a, now)?.at;
  return at != null ? whenText(new Date(at).toISOString(), new Date(now)) : '';
}

/** Which limit Claude Code's words name (@fleet/claude, classify.ts); null for one that no figure of an account's is about: a model's own, or one Fleet does not know. */
function limitOf(said: string): 'week' | 'hours' | 'any' | null {
  const named = /^(?:You've hit your |Claude )?(?:(weekly) |(session|5-hour) |usage )?limit\b/i.exec(said);
  return named && (named[1] ? 'week' : named[2] ? 'hours' : 'any');
}

/** «resets 3am (UTC)», where Claude Code's words of a limit say it («You've hit your limit · resets 3am (UTC)»). With its zone, which is that
 *  computer's: without it an owner in another would wait for the wrong hour. */
const resets = (said: string): string => /\bresets [^()\n]*[^()\s.](?: \([^()\n]+\))?/.exec(said)?.[0] ?? '';

/**
 * Whether the account a session ran out on has usage again. `ready` alone does not say it: where nobody told its computer when
 * a limit ends, that calls the account ready after an hour, to try. `known`: the end of what was used up was told, and is past;
 * or a look at /usage since found some left (a statusline drawn again may only repeat what it said before). `maybe`: only the
 * hour of that guess is over, and no words say when. Null: it has none, or Claude Code's words are all there is to go by.
 */
export function usageAgain(s: Pick<SessionInfo, 'limitHit'>, a: AccountInfo | undefined, now = Date.now()): 'known' | 'maybe' | null {
  if (!a || !hasUsage(a, now)) return null;
  const hit = s.limitHit, u = a.usage, all = spent(a), of = hit ? limitOf(hit.message) : null;
  const known = hit && of && (all.length === 0
    ? u?.source === 'probe' && (u.weekPct ?? u.sessionPct) != null && Date.parse(u.observedAt) > Date.parse(hit.at)
    : (of === 'any' || all.some((x) => x.of === of)) && all.every((x) => x.at !== null && x.at > Date.parse(hit.at) && x.at <= now));
  return known ? 'known' : last(a, now)?.text || resets(hit?.message ?? '') ? null : 'maybe';
}

/** «out of usage until 17:40»; in Claude Code's words where Fleet has no hour. `said`: what it said as the limit was hit. */
export function outOfUsage(a: AccountInfo | undefined, said: string | null = a?.depletedReason ?? null, now = Date.now()): string {
  const back = usageBack(a, now), text = last(a, now)?.text;
  return back ? `out of usage until ${back}` : ['out of usage', text ? `resets ${text}` : resets(said ?? '')].filter(Boolean).join(' · ');
}

/** A session out of usage that no other account can take on now. */
export interface Stuck {
  /** What helps, for the owner to read. */
  says: string;
  /** What they can do about it now: tell it to go on, or log this account of its computer in. Neither: only wait, or add an account. */
  goOn?: true;
  logIn?: AccountInfo;
}

/** Null while another account can take it on. Nothing starts it again by itself (hub fleet/rotation.ts). */
export function stuckOnUsage(s: Pick<SessionInfo, 'nodeId' | 'accountId' | 'limitHit'>, accounts: readonly AccountInfo[], now = Date.now()): Stuck | null {
  if (canTake(s, accounts, now).length > 0) return null;
  const own = accounts.find((a) => a.id === s.accountId), again = usageAgain(s, own, now);
  if (again === 'known') return { says: 'Its account has usage again: tell it to go on.', goOn: true };
  const text = last(own, now)?.text, end = usageBack(own, now) || (text && !s.limitHit?.message.includes(text) ? `resets ${text}` : '');
  const go = again === 'maybe' ? 'tell it to go on: its own may have some again' : `tell it to go on once its own has some again${end ? ` (${end})` : ''}`;
  if (own?.status === 'needs-login') return { says: `${own.name} is not logged in to Claude. Log it in, then ${go}.`, logIn: own };
  const rest = others(s, accounts), logIn = rest.find((a) => a.status === 'needs-login'), checked = rest.find((a) => a.status === 'unknown');
  if (logIn) return { says: `${logIn.name} is not logged in to Claude. Logged in, it can take this on if it has usage left. Or ${go}.`, logIn };
  if (checked) return { says: `${checked.name} is still being checked: it may be able to take this on. Or ${go}.` };
  return { says: `${rest.length ? 'No other account on its computer has usage left' : 'Its computer has no other account'}. Add one in Claude accounts, or ${go}.`, ...(again === 'maybe' ? { goOn: true } : {}) };
}
