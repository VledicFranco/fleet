// What a session's browser says in words (W-2), pure: the address as a site and the rest of it, never the raw line; the
// state the view is in, with at most one thing to do about it; the line on a session's card on the map; what the chip on
// its page reads; and how long the owner's hold still lasts.
import type { SessionInfo } from '@fleet/protocol';
import { siteOf, VIEW_HOLD_IDLE_MS } from '@fleet/protocol/browser';
import { sessionName } from '../data/index.ts';

/** `text` with its middle left out where it is longer than `max`: an address says most at its two ends. */
export function middle(text: string, max: number): string {
  if (text.length <= max) return text;
  const keep = Math.max(2, max - 1), head = Math.ceil(keep / 2);
  return `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`;
}

/** A long host is cut at the left: its end says whose site it is (UX.md, «Words other people or a model wrote»). */
const HOST_MAX = 40, REST_MAX = 44;

/**
 * An address for the bar over the picture: the site, strong, and what follows it, dim and cut in its middle. Null for
 * no address or a blank tab. A page that is no site (a file, a `data:` page) has no host, and its kind stands for it.
 */
export function addressOf(url: string | undefined): { host: string; rest: string } | null {
  if (!url || /^about:/i.test(url)) return null;
  const site = siteOf(url);
  if (site === null) return { host: '', rest: middle(url.replace(/^([a-z][a-z0-9+.-]*:)[\s\S]*$/i, (all, kind: string) => (/^(data|blob|javascript):$/i.test(kind) ? `${kind.slice(0, -1)} page` : all)), REST_MAX) };
  const after = url.replace(/^https?:\/\/[^/?#]*/i, '');
  return { host: site.length > HOST_MAX ? `…${site.slice(-(HOST_MAX - 1))}` : site, rest: after === '/' ? '' : middle(after, REST_MAX) };
}

/** The session whose browser a session works in: its own, or the one it joined. That is the one watched and held. */
export const viewTarget = (s: Pick<SessionInfo, 'id' | 'browser'>): string => s.browser?.join ?? s.id;

/** What its browser shows now, where it has one open: its own word, or that of the session whose browser it works in. */
export function browsingOf(s: SessionInfo, sessions: readonly SessionInfo[]): NonNullable<SessionInfo['browsing']> | null {
  return s.browsing ?? (s.browser?.join ? sessions.find((x) => x.id === s.browser!.join)?.browsing : null) ?? null;
}

/** The name of the session whose browser it joined; null when it has its own. */
const hostName = (s: SessionInfo, sessions: readonly SessionInfo[]): string | null => {
  if (!s.browser?.join) return null;
  const host = sessions.find((x) => x.id === s.browser!.join);
  return host ? sessionName(host) : 'another session';
};

/** What there is to know of a browser that is not open: when it starts, or that it does not. One that was joined starts with the session it belongs to, and not for who joined it (docs/spec.md, «A session in another's browser»). */
export function startsWhen(s: SessionInfo, sessions: readonly SessionInfo[]): string {
  const host = hostName(s, sessions);
  if (host === null) return 'Its browser starts when it next needs the web.';
  const runs = sessions.some((x) => x.id === s.browser!.join && x.state !== 'exited');
  return runs ? `It works in ${host}'s browser, which starts when ${host} next needs the web.` : `It worked in ${host}'s browser, which closed with that session.`;
}

/** The line of a session's card on the map while its browser is open (W-2 AC-1); null while it is not. */
export function browsingLine(s: SessionInfo, sessions: readonly SessionInfo[]): string | null {
  const b = browsingOf(s, sessions);
  if (!b) return null;
  if (b.held) return 'you hold its browser';
  const host = hostName(s, sessions);
  if (host !== null) return `in ${host}'s browser`;
  return b.site ? `browsing ${b.site}` : 'has its browser open';
}

/**
 * The chip on a session's page: what it reads, what the pointer says over it, and whether its browser is open now.
 * Every session has a browser of its own (ADR-040), so one that is not open is nothing to show: it asks no room, on a
 * phone least of all. A profile's or another session's browser is said while closed too, as that was the owner's choice.
 */
export function chipOf(s: SessionInfo, sessions: readonly SessionInfo[], node: string): { text: string; about: string; live: boolean; held: boolean } | null {
  if (!s.browser) return null;
  const b = browsingOf(s, sessions), host = hostName(s, sessions);
  const kind = host !== null ? `It works in ${host}'s browser, with its tabs and logins`
    : s.browser.profile ? `A browser with the profile ${s.browser.profile}: it keeps its logins on ${node}` : 'A browser of its own that keeps nothing when the session ends';
  if (!b && host === null && !s.browser.profile) return null;
  if (b) return { text: b.site ?? 'browser open', about: `${b.held ? 'You hold its browser' : 'Its browser is open'}. ${kind}`, live: true, held: b.held };
  return { text: host !== null ? `in ${host}'s browser` : `browser: ${s.browser.profile}`, about: kind, live: false, held: false };
}

/** The hub's words while a watched session's computer is away: the view stays a watcher, and the picture comes back by itself. */
export const NOT_CONNECTED = 'Its computer is not connected. The picture comes back when it is.';
/** What the hub says where asking again changes nothing: the session is gone, has no browser, or its computer's Fleet is too old. */
const FINAL = ['This session is no longer there.', 'This session has no browser.', 'The Fleet on its computer is too old to show a browser. Update it there.'];

export type Phase = 'ended' | 'away' | 'error' | 'closed' | 'connecting' | 'live' | 'held';

/**
 * The one state the view is in. `open`: the hub's own word (`view.state`), null before it came; `browsing`: the fleet
 * says its browser is open. A picture on the page stays while the hub is out of reach (`phaseOf` knows nothing of that:
 * reconnecting is silent, and the page's own bar says the hub is away).
 */
export function phaseOf(o: { ended: boolean; online: boolean; error: string | null; open: boolean | null; browsing: boolean; picture: boolean; held: boolean }): Phase {
  if (o.ended) return 'ended';
  if (!o.online || o.error === NOT_CONNECTED) return 'away';
  if (o.error !== null) return 'error';
  if (o.open === false || (o.open === null && !o.browsing && !o.picture)) return 'closed';
  if (!o.picture) return 'connecting';
  return o.held ? 'held' : 'live';
}

/** The state in a word, for the dot and for who hears the page. */
export const PHASE_WORD: Record<Phase, string> = { ended: 'ended', away: 'offline', error: 'cannot be watched', closed: 'not open', connecting: 'connecting', live: 'live', held: 'you are driving' };

/** What stands in the picture's place while there is none: what is happening, why, and whether «Try again» helps. `starts`: `startsWhen`'s word on it. */
export function phaseWords(phase: Phase, name: string, node: string, error: string | null, starts: string): { says: string; more: string | null; again: boolean } | null {
  switch (phase) {
    case 'ended': return { says: `${name} has ended.`, more: 'Its browser closed with it.', again: false };
    case 'away': return { says: `${node} is offline.`, more: `${name}'s browser can be watched again once it is back.`, again: false };
    case 'error': return { says: `${name}'s browser cannot be watched.`, more: error, again: error === null || !FINAL.includes(error) };
    // Also one that closed by itself after an hour without use: nothing is wrong, and nothing is to do.
    case 'closed': return { says: `${name} has no page open now.`, more: starts, again: false };
    case 'connecting': return { says: `Opening ${name}'s browser…`, more: null, again: false };
    default: return null;
  }
}

/**
 * Of a browser that went by itself from the place it had on the page: the words that stand in the picture's place where it has one of its own, and that the hold is
 * over where the owner had it. `back`: it is there again, which says itself; the hold is not, and is said. Null: nothing to say.
 */
export function wentWords(what: 'closed' | 'ended' | 'back', name: string, held: boolean, starts: string): { title: string; body: string } | null {
  if (what === 'back') return held ? { title: `${name}'s browser is open again`, body: 'You are not driving any more: «Take over» drives it again.' } : null;
  const w = phaseWords(what, name, '', null, starts)!;
  return { title: w.says.replace(/\.$/, ''), body: `${held ? 'You are not driving any more. ' : ''}${w.more}` };
}

/** From when on the end of the hold is counted down in sight. */
export const HOLD_WARN_MS = 30_000;

/** The seconds until the hold ends by itself, in its last half minute; null before that, and when the last move is not known. */
export function holdLeft(lastMove: number | null, now: number): number | null {
  if (lastMove === null) return null;
  const left = lastMove + VIEW_HOLD_IDLE_MS - now;
  return left > HOLD_WARN_MS ? null : Math.max(0, Math.ceil(left / 1000));
}
