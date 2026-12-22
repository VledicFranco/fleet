// How a plugin reaches its provider (ADR-017 §5): https, to the hosts its manifest names and no other port, no redirect
// followed, every request with a deadline and every answer with a size limit. In a test fleet everything goes to one
// stand-in instead (FLEET_PLUGIN_UPSTREAM), with the address it was for in a header.
import { addressOf, type PluginContext } from '@fleet/plugin-kit';
import { capped } from '../capped.ts';

const DEADLINE_MS = 30_000;
const MAX_ANSWER = 8 * 1024 * 1024;
/** Says which address a request to the stand-in was for. */
export const UPSTREAM_HEADER = 'x-fleet-upstream';

export function reach(hosts: readonly string[], signal: AbortSignal, upstream?: string): PluginContext['fetch'] {
  return async (address, init = {}) => {
    const url = addressOf(address, hosts);
    const target = upstream ? `${upstream.replace(/\/$/, '')}${url.pathname}${url.search}` : url.href;
    const res = await fetch(target, {
      method: init.method ?? 'GET', headers: { ...init.headers, ...(upstream ? { [UPSTREAM_HEADER]: url.origin } : {}) }, body: init.body,
      redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(DEADLINE_MS)]),
    });
    return capped(res, MAX_ANSWER);
  };
}
