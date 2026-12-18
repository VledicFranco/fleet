// Hooks every view uses: the live fleet state from the hub socket, the hash route, and a periodic re-render for
// relative times.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { wsManager, type StoreState } from '../data/index.ts';

export function useFleet(): StoreState {
  return useSyncExternalStore(wsManager.subscribe, wsManager.getState);
}

export type Route = { name: 'fleet' } | { name: 'session'; id: string } | { name: 'audit' } | { name: 'lysica' } | { name: 'vault' };

function parseHash(): Route {
  const h = location.hash.replace(/^#/, '');
  const m = h.match(/^\/session\/([^/?#]+)/);
  if (m) return { name: 'session', id: decodeURIComponent(m[1]) };
  if (h.startsWith('/audit')) return { name: 'audit' };
  if (h.startsWith('/lysica')) return { name: 'lysica' };
  if (h.startsWith('/vault')) return { name: 'vault' };
  return { name: 'fleet' };
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(parseHash);
  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export function navigate(path: string): void {
  location.hash = `#${path}`;
}

/** Re-render every `ms` (for relative timestamps). */
export function useTick(ms = 15000): void {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}
