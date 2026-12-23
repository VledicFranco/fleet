// A session that moves to another account, and for how long the map shows it (H-14; UX.md, «Which account it spends»). The
// page compares each session's account with the one it last had, so nothing is missed while the hub was out of reach, and
// what it only learns as it opens is no move. What just happened stands for 12 s of looking at the map, not of time: a phone taken
// out of a pocket still shows it, and so does a map seen from far, once the owner comes near enough to see its cards.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';

/** Accounts by their ids. */
export interface Move { session: string; from: string; to: string }

/** How long what just happened stays on the map, while it is looked at. */
export const SHOWN_MS = 12_000;

/** Which sessions run on another account than `before` (account by session); one that is new has not moved. */
export function movesSince(before: ReadonlyMap<string, string>, sessions: readonly SessionInfo[]): Move[] {
  return sessions.flatMap((s) => {
    const from = before.get(s.id);
    return from !== undefined && from !== s.accountId ? [{ session: s.id, from, to: s.accountId }] : [];
  });
}

/** Moved again while its move shows, a session came from where it first was; back there, it did not move. */
function together(shown: readonly Move[], more: readonly Move[]): Move[] {
  const all = new Map(shown.map((m) => [m.session, m]));
  for (const m of more) all.set(m.session, { ...m, from: all.get(m.session)?.from ?? m.from });
  return [...all.values()].filter((m) => m.from !== m.to);
}

/** Whether this tab is the one looked at. */
export function usePageShown(): boolean {
  const [shown, set] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const look = () => set(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  return shown;
}

/** Calls `over` once `what` was looked at for SHOWN_MS: they start again when it changes and when the owner comes back. */
export function useUntilLooked(what: unknown, seen: boolean, over: () => void): void {
  useEffect(() => {
    if (!what || !seen) return;
    const t = setTimeout(over, SHOWN_MS);
    return () => clearTimeout(t);
  }, [what, seen]);
}

/** The moves the map shows now. `seen`: the owner can see the map's cards. */
export function useMoves(sessions: readonly SessionInfo[], seen: boolean): readonly Move[] {
  const had = useRef(new Map<string, string>());
  const [moves, setMoves] = useState<readonly Move[]>([]);
  // Before the browser draws: the card never says the new account without the move.
  useLayoutEffect(() => {
    const more = movesSince(had.current, sessions);
    for (const s of sessions) had.current.set(s.id, s.accountId);
    if (more.length) setMoves((shown) => together(shown, more));
  }, [sessions]);
  useUntilLooked(moves.length ? moves : null, seen, () => setMoves([]));
  return moves;
}
