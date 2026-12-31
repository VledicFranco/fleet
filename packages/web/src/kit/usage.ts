// What Fleet says of an account's usage, the same on its card, on the accounts page and in New session (H-14). A figure that is
// over is not said: its window has started again, or the account was out of usage and is back, and nobody has read it since.
//
// Whether an account can take a session on (the rule of the hub's own pick, its rules/rotation.ts, so that the page offers a
// move only where there is somewhere to go), until when one that is used up cannot, and what helps a session that is out of
// usage while no other can take it on. A guess is never told as known. Pure.
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { usageNow } from '@fleet/protocol/browser';
import { relTime, whenText } from './format.ts';
import { accountRefused, payAt, PLAN_ENDED, planRefused } from './plan.ts';

export { usageNow } from '@fleet/protocol/browser';

/** What is said in the place of its figures, or of when they were read: what keeps it from being used, or that nobody read them yet. */
export const usageLine = (a: AccountInfo): string => (a.status === 'needs-login' ? 'needs a login' : accountRefused(a) ? PLAN_ENDED : a.status === 'depleted' ? 'out of usage' : 'not measured');

export type UsageLevel = 'none' | 'low' | 'mid' | 'high';
/** How near its limit a figure is: calm, from 70% a warning, from 90% near the limit; an `old` one says nothing of now, so it has none. The colours are app.css's. */
export const usageLevel = (pct: number | null | undefined, old = false): UsageLevel => (typeof pct !== 'number' || old ? 'none' : pct >= 90 ? 'high' : pct >= 70 ? 'mid' : 'low');

/**
 * Whether its figures were read too long ago to be told as how it stands: Fleet reads them every quarter of an hour, and once an hour where that fails, so nothing
 * was heard for longer than either: its computer is off, or its `/usage` cannot be read, or was told to wait (half a day at most).
 */
export const usageOld = (a: AccountInfo, now: number): boolean => now - Date.parse(a.usage?.observedAt ?? '') > OLD_MS;
const OLD_MS = 75 * 60_000;

/** When its usage was last read, by Fleet's own check or a session's statusline: «read 4m ago»; '' where it never was. */
export const usageRead = (a: AccountInfo): string => (a.usage && !Number.isNaN(Date.parse(a.usage.observedAt)) ? `read ${relTime(a.usage.observedAt)}` : '');

/** Both of its figures in words, for who hears the page: «Week 38% used, 5 h 12% used, read 4m ago»; that it is out of usage goes first. Of one that is refused they say nothing. */
export function usageSaid(a: AccountInfo, now: number): string {
  if (a.status === 'needs-login' || accountRefused(a)) return usageLine(a);
  const { week, fiveHours } = usageNow(a, now), out = a.status === 'depleted', old = usageOld(a, now);
  const figure = (of: string, pct: number | null) => pct !== null && `${of} ${Math.round(pct)}% used${!out && usageLevel(pct, old) === 'high' ? ', near its limit' : ''}`;
  const figures = [figure('Week', week), figure('5 h', fiveHours)].filter(Boolean);
  return [out && usageLine(a), ...figures, !out && !figures.length && usageLine(a), usageRead(a)].filter(Boolean).join(', ');
}

// ---- whether it can take a session on
export const hasUsage = (a: AccountInfo, now = Date.now()): boolean => a.status === 'ready' && (!a.depletedUntil || Date.parse(a.depletedUntil) <= now);

const others = (s: Pick<SessionInfo, 'nodeId' | 'accountId'>, accounts: readonly AccountInfo[]) => accounts.filter((a) => a.nodeId === s.nodeId && a.id !== s.accountId);

/** The other accounts of its computer that a session can go on with now. A cap on an account's sessions is the hub's to know: it says so when it refuses. */
export const canTake = (s: Pick<SessionInfo, 'nodeId' | 'accountId'>, accounts: readonly AccountInfo[], now = Date.now()): AccountInfo[] =>
  others(s, accounts).filter((a) => hasUsage(a, now));

const HOUR = 3_600_000;
/** One of the two an account's figures are about, as it was last read: whether it was used up, how long one lasts, and its end, the hour or only Claude Code's words for it. */
interface Window { of: 'week' | 'hours'; spent: boolean; long: number; at: number | null; text?: string | null }

function windows(a: AccountInfo | undefined): Window[] {
  const u = a?.usage;
  /** /usage gives words alone, and the hour beside them is what a statusline said before: over by then, it was the end of another window. */
  const at = (iso: string | null | undefined) => (iso && !(u?.source === 'probe' && Date.parse(iso) <= Date.parse(u.observedAt)) ? Date.parse(iso) : null);
  return [
    { of: 'week', spent: (u?.weekPct ?? 0) >= 100, long: 7 * 24 * HOUR, at: at(u?.weekResetsAt), text: u?.weekResetsText },
    { of: 'hours', spent: (u?.sessionPct ?? 0) >= 100, long: 5 * HOUR, at: at(u?.sessionResetsAt), text: u?.sessionResetsText },
  ];
}

/** Of what is still used up, what ends last, as its computer counts it (@fleet/claude, depletedUntil); the week where an hour is missing. */
function last(a: AccountInfo | undefined, now: number): Window | undefined {
  const [one, two] = windows(a).filter((w) => w.spent && (w.at === null || w.at > now));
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

type Limit = NonNullable<SessionInfo['limitHit']>;

/** The limit a session ran into, then those its account ran into since, as its other sessions were told. A model's own stops only who uses that model. */
function limits(s: Pick<SessionInfo, 'accountId' | 'limitHit'>, sessions: readonly SessionInfo[]): Limit[] {
  const own = s.limitHit;
  if (!own) return [];
  const later = sessions.flatMap((x) => (x.accountId === s.accountId && x.limitHit && x.limitHit.at > own.at && limitOf(x.limitHit.message) ? [x.limitHit] : []));
  return [own, ...later.sort((x, y) => x.at.localeCompare(y.at))];
}

/** What Claude Code said last of the limit that holds a session up, to it or to another session of its account: the hour in its own words may be over by now. */
export const saidLast = (s: Pick<SessionInfo, 'accountId' | 'limitHit'>, sessions: readonly SessionInfo[]): string => limits(s, sessions).at(-1)?.message ?? '';

/** Whether a limit is known to be over: nothing is used up as last read, and what it named has ended, or a look at /usage since found some left. (Asked of a ready account alone: a refused plan is over with that.) */
function over(hit: Limit, a: AccountInfo, now: number): boolean {
  if (planRefused(hit.message)) return !last(a, now);
  const since = Date.parse(hit.at), of = limitOf(hit.message), all = windows(a), u = a.usage;
  if (!of || last(a, now)) return false;
  // A window that began since is told only with an answer to somebody who went on. One that was running then may have ended: its end was told, and is past.
  const begun = (w: Window) => w.at !== null && w.at - w.long >= since;
  const ended = (w: Window) => begun(w) || (w.at !== null && w.at > since && w.at <= now);
  const named = all.filter((w) => (of === 'any' ? w.spent : w.of === of));
  return (named.length > 0 && named.every(ended)) || (of === 'any' && all.some(begun))
    || (u?.source === 'probe' && (u.weekPct ?? u.sessionPct) != null && Date.parse(u.observedAt) > since);
}

/**
 * Whether the account a session ran out on has usage again. `ready` alone does not say it: where nobody told its computer when
 * a limit ends, that calls the account ready after an hour, to try. `known`: every limit it ran into since then is over. `maybe`:
 * only the hour of that guess is over, and no words say when. Null: it has none, or Claude Code's words are all there is to go by.
 */
export function usageAgain(s: Pick<SessionInfo, 'accountId' | 'limitHit'>, a: AccountInfo | undefined, sessions: readonly SessionInfo[], now = Date.now()): 'known' | 'maybe' | null {
  if (!a || !hasUsage(a, now)) return null;
  const hits = limits(s, sessions);
  if (hits.length > 0 && hits.every((h) => over(h, a, now))) return 'known';
  return last(a, now)?.text || hits.some((h) => resets(h.message)) ? null : 'maybe';
}

/** «out of usage until 17:40»; in Claude Code's words where Fleet has no hour. `said`: what it said as the limit was hit. Of a refused plan that, and no hour. */
export function outOfUsage(a: AccountInfo | undefined, said: string | null = a?.depletedReason ?? null, now = Date.now()): string {
  if (a ? accountRefused(a) : planRefused(said)) return PLAN_ENDED;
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
export function stuckOnUsage(s: Pick<SessionInfo, 'nodeId' | 'accountId' | 'limitHit'>, accounts: readonly AccountInfo[], sessions: readonly SessionInfo[], now = Date.now()): Stuck | null {
  if (canTake(s, accounts, now).length > 0) return null;
  const own = accounts.find((a) => a.id === s.accountId), again = usageAgain(s, own, sessions, now);
  if (again === 'known') return { says: 'Its account has usage again: tell it to go on.', goOn: true };
  // When is said only where its own words, which stand beside this, do not say it.
  const text = last(own, now)?.text, said = text ? `resets ${text}` : resets(saidLast(s, sessions)), end = usageBack(own, now) || (s.limitHit?.message.includes(said) ? '' : said);
  const go = own && accountRefused(own) ? `pay for its own (${payAt(own)}) and tell it to go on once that is ready` : again === 'maybe' ? 'tell it to go on: its own may have some again' : `tell it to go on once its own has some again${end ? ` (${end})` : ''}`;
  if (own?.status === 'needs-login') return { says: `${own.name} is not logged in to Claude. Log it in, then ${go}.`, logIn: own };
  const rest = others(s, accounts), logIn = rest.find((a) => a.status === 'needs-login'), checked = rest.find((a) => a.status === 'unknown');
  if (logIn) return { says: `${logIn.name} is not logged in to Claude. Logged in, it can take this on if it has usage left. Or ${go}.`, logIn };
  if (checked) return { says: `${checked.name} is still being checked: it may be able to take this on. Or ${go}.` };
  return { says: `${rest.length ? `No other account on its computer ${rest.some(accountRefused) ? 'can be used now' : 'has usage left'}` : 'Its computer has no other account'}. Add one in Claude accounts, or ${go}.`, ...(again === 'maybe' ? { goOn: true } : {}) };
}

/** What «Move to» says first: that Fleet picks the account, or why there is none to pick. */
export function moveFirst(s: Pick<SessionInfo, 'nodeId' | 'accountId'>, accounts: readonly AccountInfo[], now = Date.now()): string {
  const rest = others(s, accounts);
  if (canTake(s, accounts, now).length > 0) return 'Most headroom';
  return !rest.length ? 'No other account' : rest.some((a) => a.status === 'needs-login' || a.status === 'unknown') ? 'None is ready now' : rest.some(accountRefused) ? 'None can be used now' : 'None has usage left';
}
