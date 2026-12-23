// The accounts no plugin reaches, as the hub has them now: read when the page opens and again when something that decides how
// one stands changes (an account, a browser's switch, a session with a browser, a computer that comes or goes).
import { useEffect, useMemo, useState } from 'react';
import type { ConnectionInfo } from '@fleet/protocol';
import { connectionsApi, errorText } from '../data/index.ts';
import { useFleet } from '../kit/index.ts';
import { notOfPlugins } from './place.ts';

/** `list` null: not known yet, or `error` says why not. `reload`: after a change made here. */
export interface Accounts { list: ConnectionInfo[] | null; error: string | null; reload: () => void }

export function useAccounts(): Accounts {
  const { events, sessions, nodes } = useFleet();
  const [state, setState] = useState<Omit<Accounts, 'reload'>>({ list: null, error: null });
  const [reloads, setReloads] = useState(0);
  // The newest event's id: a count could stay put while old events fall off the store's end.
  const changed = useMemo(() => events.reduce((m, e) => (/^audit\.(connection|vault)\./.test(e.kind) ? Math.max(m, e.id) : m), 0), [events]);
  const holders = useMemo(() => sessions.filter((s) => s.browser).map((s) => `${s.id} ${s.state === 'exited'}`).join(), [sessions]);
  const computers = useMemo(() => nodes.map((n) => `${n.id} ${n.online} ${n.name}`).join(), [nodes]);
  useEffect(() => {
    let left = false;
    connectionsApi.list().then(
      (l) => { if (!left) setState({ list: notOfPlugins(l.connections ?? []), error: null }); },
      (e) => { if (!left) setState((was) => ({ list: was.list, error: errorText(e) })); },
    );
    return () => { left = true; };
  }, [changed, holders, computers, reloads]);
  return { ...state, reload: () => setReloads((n) => n + 1) };
}
