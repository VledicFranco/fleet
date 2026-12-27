// A session's browser, watched, held, read and joined (W-1 and W-2, ADR-040), pure: which browser a session works in (its
// own, or the one of the session it joined), why one cannot be watched, whether the owner holds it, whether the supervisor
// may read what it shows (an isolated one unless the owner has had their hands in it; a named profile only once the
// owner opened it to agents, as at spawn: vault.ts profileRefusal), and whether a new session may join one (the same
// computer, a running session with a browser of its own; the supervisor only where she could have been given that browser).
import type { Actor, SessionInfo } from '@fleet/protocol';
import { profileRefusal, type ProfileRecord, type SpawnRefusal } from './vault.ts';

type Browsing = Pick<SessionInfo, 'id' | 'nodeId' | 'state' | 'browser' | 'browsing'>;

/** What a page that asks to watch is told when it cannot (`view.error`), in the owner's words. */
export const VIEW_GONE = 'This session is no longer there.';
export const VIEW_NO_BROWSER = 'This session has no browser.';
export const VIEW_OLD_NODE = 'The Fleet on its computer is too old to show a browser. Update it there.';
export const VIEW_OFFLINE = 'Its computer is not connected. The picture comes back when it is.';
/** What a read of a browser that failed is answered with (`GET /api/sessions/:id/browser`), whatever its computer said: that can quote the page. */
export const LOOK_UNREAD = 'that browser could not be read as text now: its computer did not answer, or the page in front did not; look again shortly';

/** The session whose browser `s` works in: itself, or the one it joined; null when that one is no longer known. */
export function browserHost<T extends Browsing>(s: T, find: (id: string) => T | undefined): T | null {
  const join = s.browser?.join;
  return join === undefined ? s : find(join) ?? null;
}

/** The owner holds the browser `s` works in, as its computer last said of it or of the session it joined. */
export function browserHeld<T extends Browsing>(s: T, find: (id: string) => T | undefined): boolean {
  return Boolean(s.browsing?.held || browserHost(s, find)?.browsing?.held);
}

/**
 * The owner has held the browser `s` works in since it opened, as its computer says of it or of the session it joined:
 * they may have logged in there by hand, so an isolated one is no longer a browser with nothing of theirs in it.
 */
export function browserTouched<T extends Browsing>(s: T, find: (id: string) => T | undefined): boolean {
  return Boolean(s.browsing?.touched || browserHost(s, find)?.browsing?.touched);
}

/** Why the browser of `s` cannot be watched, held or read at all, or null. `views`: its computer shows browsers (its hello). */
export function viewRefusal(s: Browsing | undefined, views: boolean): string | null {
  if (!s) return VIEW_GONE;
  if (!s.browser) return VIEW_NO_BROWSER;
  return views ? null : VIEW_OLD_NODE;
}

/** The profile of the browser `s` works in: its host's where that is known, else what it reports itself; null for an isolated one. */
export function browserProfile<T extends Browsing>(s: T, find: (id: string) => T | undefined): string | null {
  return (browserHost(s, find) ?? s).browser?.profile ?? null;
}

/**
 * Whether `actor` may read what the browser of `s` shows (`browser.look`): the owner always; the supervisor an isolated
 * one the owner has not held since it opened (`browserTouched`), and a named profile only while the owner has it open
 * to agents, by the rule a spawn with it is judged by.
 * `record`: the hub's record of a profile on that computer. `her`: what the owner calls the supervisor now.
 */
export function lookRefusal<T extends Browsing>(actor: Actor, s: T, find: (id: string) => T | undefined, record: (profile: string) => ProfileRecord | null, her: string): SpawnRefusal | null {
  const profile = browserProfile(s, find);
  if (profile === null) return actor !== 'human' && browserTouched(s, find) ? { status: 403, error: 'the owner has had their hands in this browser, so it may hold a login of theirs: only the owner reads what it shows' } : null;
  if (!profileRefusal(actor, profile, record(profile), her)) return null;
  return { status: 403, error: `this session works in the browser profile ${profile}, which the owner has not opened to agents: only the owner reads what it shows` };
}

/**
 * Whether a session started by `actor` on `nodeId` may work in the browser of `target` (`browser.join`, ADR-040): that
 * session is known (404), runs on the same computer, has not ended, has a browser and that browser is its own, and its
 * computer shares browsers (`views`) (409 each). The supervisor joins only a browser she could have been given: an
 * isolated one the owner has not held since it opened, or a profile open to agents (403); the owner any.
 */
export function joinRefusal(actor: Actor, target: Browsing | undefined, nodeId: string, views: boolean, record: (profile: string) => ProfileRecord | null, her: string): SpawnRefusal | null {
  if (!target) return { status: 404, error: 'there is no such session to join' };
  if (target.nodeId !== nodeId) return { status: 409, error: 'a session joins the browser of one on its own computer, and that session runs on another' };
  if (target.state === 'exited') return { status: 409, error: 'that session has ended, and its browser with it' };
  if (!target.browser) return { status: 409, error: 'that session has no browser to join' };
  if (target.browser.join !== undefined) return { status: 409, error: `that session works in the browser of session ${target.browser.join}: join that one` };
  if (!views) return { status: 409, error: 'the Fleet on that computer is too old for two sessions to share a browser: update it' };
  const profile = target.browser.profile;
  if (profile === null) return actor !== 'human' && target.browsing?.touched ? { status: 403, error: 'the owner has had their hands in that session\'s browser, so it may hold a login of theirs: a helper there is theirs to start' } : null;
  if (!profileRefusal(actor, profile, record(profile), her)) return null;
  return { status: 403, error: `that session works in the browser profile ${profile}, which the owner has not opened to agents (${her} may join a session with a fresh browser)` };
}
