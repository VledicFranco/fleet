// Lysica as the views see her: her session (her.ts), the hub's status (drive switch, Gemini, the keeper, her last answer),
// re-read when her session changes, when the hub is back, and when a Lysica event, an audit entry of hers (the keeper
// waiting, failing or waking her, the drive switch) or an answer arrives, so a page never shows a stale "waking up".
import { useCallback, useEffect, useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { lysicaApi, type LysicaManifest, type LysicaStatus } from '../data/index.ts';
import { useFleet } from '../kit/index.ts';
import { herSession } from './her.ts';

export function useLysica(): { s: SessionInfo | null; status: LysicaStatus | null; refresh: () => void; setStatus: (f: (st: LysicaStatus | null) => LysicaStatus | null) => void } {
  const fleet = useFleet();
  const [status, setStatus] = useState<LysicaStatus | null>(null);
  const s = herSession(fleet.sessions, fleet.nodes, status?.retired);
  const lastLysicaEvent = fleet.events.findLast((e) => e.kind.startsWith('lysica.') || e.kind.startsWith('audit.lysica.') || (e.kind === 'hook.Stop' && e.sessionId === s?.id))?.id ?? 0;
  const refresh = useCallback(() => { void lysicaApi.status().then(setStatus, () => undefined); }, []);
  useEffect(refresh, [refresh, s?.id, fleet.connected, lastLysicaEvent]);
  // While she is not running, ask again every few seconds: the keeper's state moves on its own (back-off, waking).
  useEffect(() => {
    if (s) return;
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [s, refresh]);
  return { s, status, refresh, setStatus };
}

/** Her art manifest (which portraits and stickers exist), read once by each view that draws her. */
export function useManifest(): LysicaManifest | null {
  const [manifest, setManifest] = useState<LysicaManifest | null>(null);
  useEffect(() => { void lysicaApi.manifest().then(setManifest); }, []);
  return manifest;
}
