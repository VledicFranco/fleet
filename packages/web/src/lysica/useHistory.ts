// What the page has of one session's events while its conversation is on show: hers on her page, a worker's on its session's page (session/Chat.tsx). The rules are her.ts's (`History`).
import { useEffect, useRef, useState } from 'react';
import type { FleetEvent } from '@fleet/protocol';
import { lysicaApi } from '../data/index.ts';
import { useFleet } from '../kit/index.ts';
import { askHistory, HISTORY, historyView, keepCame, overOlderLog, settleHistory, type History } from './her.ts';
import { useSame } from './useLysica.ts';

/** `sid`: whose (null: nothing is asked for). `live`: its events among the fleet's newest. `again`: asks once more, after it failed. `behind`: the link to the hub is cut, or it was and what came meanwhile is still asked for. */
export function useHistory(sid: string | null): { shown: ReturnType<typeof historyView>; live: FleetEvent[]; again: () => void; behind: boolean } {
  const fleet = useFleet();
  const [hist, setHist] = useState<History | null>(null);
  const [known, setKnown] = useState(fleet.back);
  // The hub is back with an older log: what of hers is not in it goes before anything is drawn again, for its numbers are other events' now.
  if (known !== fleet.back) { setKnown(fleet.back); setHist((h) => (h && fleet.back ? overOlderLog(h, fleet.back, fleet.events) : h)); }
  const [behind, setBehind] = useState(false);
  if (sid && !fleet.connected && !behind) setBehind(true);
  const [retry, setRetry] = useState(0); // a trigger for "Try again" (the load's number is `loads`)
  const loads = useRef(0); // each load of her history has its number (History.gen)
  const load = useRef<string | null>(null); // the one on show: whose, and after which "Try again"
  // The same list until one of hers comes or goes: what is made of it is not made anew at each event of another session.
  const live = useSame(fleet.events.filter((e) => e.sessionId === sid));
  // Asked for once she is shown, at "Try again", and each time the hub is back: it greets with the newest events of the whole fleet
  // (hub fleet/hub.ts), and what she said meanwhile may be in none of them.
  useEffect(() => {
    const now = sid && `${sid} ${retry}`, again = now === load.current;
    load.current = now;
    if (!sid || (again && !fleet.connected)) return;
    const gen = again ? loads.current : ++loads.current;
    setHist((h) => askHistory(h, sid, gen));
    // Applied only for the session still shown (settleHistory); a request she moved off from is also aborted. One that
    // never answers fails after 15 s.
    const ctl = new AbortController();
    let moved = false;
    const timer = setTimeout(() => ctl.abort(), 15_000);
    void lysicaApi.events(sid, HISTORY, ctl.signal)
      .then((events) => { if (!moved) setHist((h) => settleHistory(h, sid, gen, { events })); })
      .catch(() => { if (!moved) setHist((h) => settleHistory(h, sid, gen, { failed: true })); })
      .finally(() => { clearTimeout(timer); if (!moved) setBehind(false); });
    return () => { moved = true; clearTimeout(timer); ctl.abort(); };
  }, [sid, retry, fleet.connected]);
  // After the request, which notes how far the page had her words until then.
  useEffect(() => { if (sid) setHist((h) => keepCame(h, sid, live)); }, [live, sid]);
  return { shown: historyView(hist, sid ?? ''), live, again: () => setRetry((n) => n + 1), behind };
}
