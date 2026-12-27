// A session's browser, watched, held, read and joined (W-1 and W-2, ADR-040), pure: which browser a session works in (its
// own, or the one of the session it joined), why one cannot be watched, whether the owner holds it, whether the supervisor
// may read what it shows (an isolated one unless the owner has had their hands in it; a named profile only once the
// owner opened it to agents, as at spawn: vault.ts profileRefusal), whether a new session may join one (the same
// computer, a running session with a browser of its own; anyone but the owner only where they could have been given that
// browser and may act on its session, which holds no secret closed to agents: hostRefusal), whether one that joined is
// started there again (rejoinRefusal), and that no yes starts a browser tool while the owner holds the browser.
import type { Actor, SessionInfo, VaultEntry } from '@fleet/protocol';
import { arbitrate } from './arbitration.ts';
import { closedSecrets, profileRefusal, type ProfileRecord, type SpawnRefusal } from './vault.ts';

type Browsing = Pick<SessionInfo, 'id' | 'nodeId' | 'state' | 'browser' | 'browsing'>;
/** A session whose browser another would work in. */
type Host = Browsing & Pick<SessionInfo, 'role' | 'grant'>;

/** What the hub knows of a session as someone asks to work in its browser. */
export interface HostFacts {
  /** The hub's record of a profile on that session's computer. */
  record: (profile: string) => ProfileRecord | null;
  /** What the owner calls the supervisor now. */
  her: string;
  /** The owner is at work in that session (Hub.humanIsActive). */
  humanActive: boolean;
  /** The owner lets the supervisor drive every worker (arbitration.ts DRIVE_ALL). */
  driveAll: boolean;
  /** The names of the vault secrets that session holds. */
  held: readonly string[];
  /** The vault's secrets as listed, or null while it is not open. */
  entries: readonly VaultEntry[] | null;
}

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

/** Which browser `s` works in, by the session it belongs to: the one it joined, else itself. */
export const browserKey = (s: Pick<Browsing, 'id' | 'browser'>): string => s.browser?.join ?? s.id;

/**
 * The owner holds the browser `s` works in, as its computer says of any session in that browser: itself, the one it
 * joined, or one that joined it. A hold is the owner at work in each of them (Hub.humanIsActive).
 */
export function browserHeldAmong(s: Browsing | undefined, all: Iterable<Browsing>): boolean {
  if (!s) return false;
  if (s.browsing?.held) return true;
  const key = browserKey(s);
  for (const x of all) if (x.browsing?.held && x.nodeId === s.nodeId && browserKey(x) === key) return true;
  return false;
}

/** The tools of a session's browser, as Claude Code names them in what it asks. */
const BROWSER_TOOL = 'mcp__playwright__';

/**
 * Why a yes is not given now to what `s` asks, or null: it asks for a browser tool while the owner holds its browser, and
 * the tool would run under their hand (the hold is asked before the question is drawn, never after its answer). For every
 * actor; a no (`no`) is always taken. A question the hub holds no words of names no tool: its computer decides that one.
 */
export function heldAnswerRefusal(actor: Actor, no: boolean, s: Browsing & Pick<SessionInfo, 'pendingPermission'>, all: Iterable<Browsing>): string | null {
  if (no || !s.pendingPermission?.tool.startsWith(BROWSER_TOOL) || !browserHeldAmong(s, all)) return null;
  return actor === 'human' ? 'You hold its browser: hand it back, then answer.' : 'The owner holds its browser: a yes to a browser tool waits until they hand it back; a no is taken';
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
 * to agents, by the rule a spawn with it is judged by. `old`: what the hub has of it may be over (its computer has
 * not reported since it last linked, or tells of it, or of the session it joined, known here or not, in a way this hub cannot read), so
 * whether the owner's hands were in it since cannot be told: only the owner reads it then (503).
 * `record`: the hub's record of a profile on that computer. `her`: what the owner calls the supervisor now.
 */
export function lookRefusal<T extends Browsing>(actor: Actor, s: T, find: (id: string) => T | undefined, record: (profile: string) => ProfileRecord | null, her: string, old = false): SpawnRefusal | null {
  if (old && actor !== 'human') return { status: 503, error: 'this hub cannot tell what became of this browser since it last read of it (its computer has yet to report, or tells of it in a way this hub cannot read): until it can, only the owner reads what it shows' };
  const profile = browserProfile(s, find);
  if (profile === null) return actor !== 'human' && browserTouched(s, find) ? { status: 403, error: 'the owner has had their hands in this browser, so it may hold a login of theirs: only the owner reads what it shows' } : null;
  if (!profileRefusal(actor, profile, record(profile), her)) return null;
  return { status: 403, error: `this session works in the browser profile ${profile}, which the owner has not opened to agents: only the owner reads what it shows` };
}

/**
 * Whether `actor` may have a session work in the browser of `target`, at its start and when it is started again: the
 * owner always. Anyone else only in a browser they could have been given (an isolated one the owner has not held since
 * it opened, or a profile open to agents), of a session they may act on as arbitration judges every other act (the
 * supervisor needs the drive grant, and never while the owner is at work there; her own browser she shares without
 * one, never while the owner holds it, and as any isolated one not once they have), where no session in that browser holds a vault secret the owner closed to
 * agents: a login made with one may be open there (503 while the vault is shut: which are held cannot be told).
 */
export function hostRefusal(actor: Actor, target: Host, f: HostFacts): SpawnRefusal | null {
  if (actor === 'human') return null;
  const profile = target.browser?.profile ?? null;
  if (profile === null && target.browsing?.touched) return { status: 403, error: 'the owner has had their hands in that session\'s browser, so it may hold a login of theirs: a helper there is theirs to start' };
  if (profileRefusal(actor, profile, profile === null ? null : f.record(profile), f.her)) return { status: 403, error: `that session works in the browser profile ${profile}, which the owner has not opened to agents (${f.her} may join a session with a fresh browser)` };
  // Her own browser is hers to share: a supervisor session has no grant to give, so none is asked, and the owner's words to her are the order
  // itself, not them at work there; their hold of that browser is. On an isolated one, as hers is when the hub starts her, a hold comes with
  // `touched` and is closed above until she starts again, so this line is reached only for a browser of hers on a named profile, which no
  // start gives her today.
  const hers = actor === 'supervisor' && target.role === 'supervisor';
  if (hers && target.browsing?.held) return { status: 409, error: 'the owner holds that browser: a helper in it waits until they hand it back' };
  const may = hers ? { verdict: 'ok' as const } : arbitrate(actor, target, f.humanActive, 'act', f.driveAll);
  if (may.verdict === 'refuse') {
    if (may.status === 409) return { status: 409, error: 'the owner is at work in that session: a helper in its browser waits until they are done' };
    return { status: 403, error: `${f.her} may not act on that session (${may.reason}), and a helper in its browser acts in it: the owner starts one there, or gives ${f.her} that session to drive` };
  }
  if (!f.held.length) return null;
  if (!f.entries) return { status: 503, error: 'a session in that browser holds vault secrets and the vault is not open, so whether one is closed to agents cannot be told: a helper there is the owner\'s to start' };
  const closed = closedSecrets(f.held, f.entries);
  return closed.length ? { status: 403, error: `a session in that browser holds a secret closed to agents (${closed.join(', ')}), and the browser may be logged in with it: a helper there is the owner's to start` } : null;
}

/**
 * Whether a session started by `actor` on `nodeId` may work in the browser of `target` (`browser.join`, ADR-040): that
 * session is known (404), runs on the same computer, has not ended, has a browser and that browser is its own, and its
 * computer shares browsers (`views`) (409 each). Then whether `actor` may work there at all: hostRefusal. `unread`:
 * its computer tells of that session now in a way this hub cannot read, so what the hub has of it may be over, and
 * nobody but the owner is put there on it (503).
 */
export function joinRefusal(actor: Actor, target: Host | undefined, nodeId: string, views: boolean, f: HostFacts, unread = false): SpawnRefusal | null {
  if (!target) return { status: 404, error: 'there is no such session to join' };
  if (target.nodeId !== nodeId) return { status: 409, error: 'a session joins the browser of one on its own computer, and that session runs on another' };
  // Before anything is read off it: whether it has ended or has a browser may be over too.
  if (unread && actor !== 'human') return { status: 503, error: `this hub cannot read what its computer tells of that session now, so whether ${f.her} may work in its browser cannot be told: a helper there is the owner's to start` };
  if (target.state === 'exited') return { status: 409, error: 'that session has ended, and its browser with it' };
  if (!target.browser) return { status: 409, error: 'that session has no browser to join' };
  if (target.browser.join !== undefined) return { status: 409, error: `that session works in the browser of session ${target.browser.join}: join that one` };
  if (!views) return { status: 409, error: 'the Fleet on that computer is too old for two sessions to share a browser: update it' };
  return hostRefusal(actor, target, f);
}

/**
 * Whether `actor` may start a session again that joined the browser of `host`. The owner always. The hub itself
 * always (`system`, a rotation: P-5): it moves a session that runs, which is in that browser already and stays there
 * whatever is refused here. The supervisor (a handoff) as that start would be judged now (hostRefusal), so what changed
 * since counts: the owner's hands in that browser, a grant taken back, a profile or a secret closed. Where the session
 * it joined has ended, or has no browser just now (one that could not be made ready is there again at its next start),
 * its grant and the secrets held there are judged all the same: the helper is in its browser as soon as there is one,
 * and nobody is asked then. Only the owner's hands are not: they ended with that browser. `unread`: its computer
 * tells of that session now in a way this hub cannot read, known from before or not, or has not reported since it
 * last linked (a hub that just started, a link that broke): it may run, what the hub last read of it may be over, and none of this can be told (503).
 * Where that session is gone, or itself works in another's browser, there is nothing to join.
 */
export function rejoinRefusal(actor: Actor, host: Host | undefined, f: HostFacts, unread = false): SpawnRefusal | null {
  if (actor !== 'supervisor') return null;
  if (unread) return { status: 503, error: `this hub cannot read what its computer tells of the session whose browser it joined, or has not heard of it yet, so whether ${f.her} may work there cannot be told: the owner starts it again` };
  if (!host || host.browser?.join !== undefined) return null;
  return hostRefusal(actor, host.state === 'exited' || !host.browser ? { ...host, browsing: null } : host, f);
}
