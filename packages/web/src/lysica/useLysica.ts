// Lysica as the views see her: her session (her.ts), the hub's status (drive switch, Gemini, the keeper, her last answer, what she said of
// ended work), re-read when her session changes, when the hub is back, and when a Lysica event, an audit entry of hers (the keeper
// waiting, failing or waking her, the drive switch), an answer or that she was told of ended work arrives, so a page never shows a stale "waking up".
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { lysicaApi, personas, useCommander, type LysicaManifest, type LysicaStatus } from '../data/index.ts';
import { useAsked, type Asked } from '../decisions/index.ts';
import { useFleet } from '../kit/index.ts';
import { newestId } from './chat.ts';
import { herSession } from './her.ts';

/** This list, or the one before it for as long as both hold the same: what is made of it is then not made anew. */
export function useSame<T>(now: T[]): T[] {
  const had = useRef(now);
  if (now.length !== had.current.length || now.some((x, i) => x !== had.current[i])) had.current = now;
  return had.current;
}

/**
 * `upTo`: how far `status` says what the owner has yet to see of ended work (`endedWork`): the hub had every event up to that one as it answered. 0: it has said
 * nothing yet; null: it says nothing of that (a hub of an older release). `refresh`: asks now; rejects where no answer comes.
 */
export interface Hers { s: SessionInfo | null; status: LysicaStatus | null; upTo: number | null; refresh: () => Promise<void>; setStatus: (f: (st: LysicaStatus | null) => LysicaStatus | null) => void }

/** A hub that did not answer is asked again after this long. */
export const AGAIN_MS = 5000;

export function useLysica(): Hers {
  const fleet = useFleet();
  const [status, setStatus] = useState<LysicaStatus | null>(null);
  /** The newest event this page had as it asked, and in which log of the hub's: one put back (a backup restored) begins its numbers again. */
  const [asked, setAsked] = useState({ to: 0, log: 0 }), log = fleet.back?.times ?? 0, { connected } = fleet;
  const s = herSession(fleet.sessions, fleet.nodes, status?.retired);
  const lastLysicaEvent = fleet.events.findLast((e) => e.kind.startsWith('lysica.') || e.kind.startsWith('audit.lysica.') || e.kind === 'task.told' || (e.kind === 'hook.Stop' && e.sessionId === s?.id))?.id ?? 0;
  const newest = useRef({ to: 0, log }), asks = useRef({ last: 0, had: 0 });
  newest.current = { to: newestId(fleet.events), log };
  const refresh = useCallback(async () => {
    const n = ++asks.current.last, at = newest.current, now = await lysicaApi.status();
    if (n < asks.current.had) return; // one asked for later was here first
    asks.current.had = n;
    setStatus(now);
    setAsked(at);
  }, []);
  const look = useCallback(() => { void refresh().catch(() => undefined); }, [refresh]);
  useEffect(() => {
    let over = false, again: ReturnType<typeof setTimeout> | undefined;
    // Out of reach, it is asked as it is back.
    const ask = () => { void refresh().catch(() => { if (!over && connected) again = setTimeout(ask, AGAIN_MS); }); };
    ask();
    return () => { over = true; clearTimeout(again); };
  }, [refresh, s?.id, connected, lastLysicaEvent]);
  // While she is not running, ask again every few seconds: the keeper's state moves on its own (back-off, waking).
  useEffect(() => {
    if (s) return;
    const t = setInterval(look, 4000);
    return () => clearInterval(t);
  }, [s, look]);
  const upTo = !status || asked.log !== log ? 0 : !status.endedWork ? null : Math.max(asked.to, status.lastReply?.id ?? 0, ...status.endedWork.map((r) => r.id));
  return { s, status, upTo, refresh, setStatus };
}

/** What stands in her conversation of what she asks: the page decides it once, for her conversation and the canvas's tray (decisions/AskedHere.tsx, `HerAsked`).
 *  `asks`: it is asked there, not in the tray (app/App.tsx). `beside`: the tray is in sight beside her conversation. */
export function useHerAsked(asks: boolean, beside: boolean): Asked {
  const { s } = useLysica();
  return useAsked(s?.id ?? null, { one: true, beside, off: !asks });
}

/** A look's art manifest (which portraits and stickers exist): the look of the persona in force, unless one is named.
 *  Read once per look by the page; null until it is there, while another look loads, and before the page knows who is
 *  in force (never a flash of the other one's pictures). */
export function useManifest(look?: string): LysicaManifest | null {
  const c = useCommander();
  const want = look ?? (c.loaded ? c.look : null);
  const [manifest, setManifest] = useState<LysicaManifest | null>(null);
  useEffect(() => {
    if (!want) return;
    let live = true;
    void lysicaApi.manifest(want).then((m) => { if (live) setManifest(m); });
    return () => { live = false; };
  }, [want]);
  return want && manifest?.base === `/${want}/` ? manifest : null;
}

/** Who the commander is, read once the page is in and again whenever the hub says it changed (by this page, another
 *  device or a hand edit of her file: each is an audit entry, or her file's failure). Called once, by the app. */
export function usePersonas(): void {
  const fleet = useFleet();
  const changed = fleet.events.findLast((e) => e.kind === 'audit.lysica.persona' || e.kind === 'lysica.persona.failed')?.id ?? 0;
  useEffect(() => { if (fleet.connected) void personas.load(); }, [fleet.connected, changed]);
}
