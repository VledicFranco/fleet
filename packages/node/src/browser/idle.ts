// When the node closes a browser nobody uses (ADR-040), pure. The session's own server would close an isolated one an
// hour after ITS last tool call, under the owner's hand and under a session that joined; it is started without that
// timer (server.ts), and the node, which sees every session's calls (the hook asked before each), the owner's hold and
// who watches, closes it by this rule instead. A browser with a profile is never closed for want of use: its window is the owner's.

/** An isolated browser is closed after this long without a browser tool called in it by any session, a hold, or a watcher (ms). */
export const IDLE_CLOSE_MS = 60 * 60_000;

/** What of a browser the rule is judged by. `usedAt`: when a session last called a browser tool in it, or the owner last held, moved or watched it. */
export interface Use { isolated: boolean; held: boolean; watched: boolean; usedAt: number }

/** Whether that browser is closed now. */
export function idleNow(u: Use, now: number, after: number = IDLE_CLOSE_MS): boolean {
  return u.isolated && !u.held && !u.watched && now - u.usedAt >= after;
}

/** What of a running browser is closed: when it was last used, whether it is held, and its end. */
export interface Closable { hostId: string; usedAt: number; hold: unknown; attached: { end(): Promise<void> } | null }

/**
 * An isolated browser nobody used for an hour is closed, logins and all; the session's next browser tool opens a new
 * one. A hold or a watcher is use. One that would not close is tried again after as long.
 */
export function closeIdle(live: Closable, o: { isolated: boolean; watched: boolean }, now: number): void {
  const held = live.hold !== null;
  if (held || o.watched) live.usedAt = now;
  if (!idleNow({ ...o, held, usedAt: live.usedAt }, now)) return;
  live.usedAt = now;
  void live.attached?.end().catch(() => console.error(`[fleet-node] session ${live.hostId}: its browser, which nobody used for an hour, could not be closed`));
}
