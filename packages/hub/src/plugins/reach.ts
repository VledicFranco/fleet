// How a plugin reaches its provider (ADR-017 §5): https, to the hosts its manifest names and no other port, no redirect
// followed, every request with a deadline and every answer with a size limit. In a test fleet everything goes to one
// stand-in instead (FLEET_PLUGIN_UPSTREAM), with the address it was for in a header.
import { addressOf, TooLarge, type PluginContext } from '@fleet/plugin-kit';

const DEADLINE_MS = 30_000;
const MAX_ANSWER = 8 * 1024 * 1024;
/** Says which address a request to the stand-in was for. */
export const UPSTREAM_HEADER = 'x-fleet-upstream';

async function capped(res: Response): Promise<Response> {
  if (!res.body || [204, 205, 304].includes(res.status)) return new Response(null, { status: res.status, headers: res.headers });
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.byteLength;
    if (size > MAX_ANSWER) throw new TooLarge('It answers with more than Fleet reads at once');
    parts.push(part);
  }
  // The body is read and unpacked here: what said how it came packed is no longer true.
  const headers = new Headers(res.headers);
  for (const h of ['content-encoding', 'content-length', 'transfer-encoding']) headers.delete(h);
  return new Response(Buffer.concat(parts), { status: res.status, headers });
}

export function reach(hosts: readonly string[], signal: AbortSignal, upstream?: string): PluginContext['fetch'] {
  return async (address, init = {}) => {
    const url = addressOf(address, hosts);
    const target = upstream ? `${upstream.replace(/\/$/, '')}${url.pathname}${url.search}` : url.href;
    const res = await fetch(target, {
      method: init.method ?? 'GET', headers: { ...init.headers, ...(upstream ? { [UPSTREAM_HEADER]: url.origin } : {}) }, body: init.body,
      redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(DEADLINE_MS)]),
    });
    return capped(res);
  };
}
