// The domains' route (A-14, ADR-021, docs/spec.md «Domains»): the owner reads what the hub took from their file and what it
// names that Fleet does not have now. Owner only: it names vault secrets the supervisor may not know of. No route writes the
// file. Each session's domain and the domains' names are in GET /api/fleet.
import type { DomainsReport } from '@fleet/protocol';
import { folderWarnings, nameWarnings, type AskFolder } from '../domains/index.ts';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { Router } from './router.ts';
import type { VaultDeps } from './vault.ts';

/** How long a computer may take to say what a folder is; past it, nothing is said of that folder there. */
const ASK_MS = 5000;

export function domainRoutes(r: Router, hub: Hub, { vault }: VaultDeps): void {
  const ask: AskFolder = async (nodeId, cwd) => {
    try { return await hub.rpc(nodeId, 'workdirs.resolve', { cwd }, ASK_MS); } catch (e) {
      // 400: the computer answered no. Anything else: it went away or took too long, and said nothing of the folder.
      return e instanceof HttpError && e.status === 400 ? { refused: e.message } : null;
    }
  };
  r.route('GET', '/api/domains', async (): Promise<DomainsReport> => {
    const { file, domains } = hub.domains.config;
    const secrets = vault ? new Set(vault.list().map((s) => s.name)) : undefined;
    const unchecked = !vault && domains.some((d) => d.secrets.length) ? ['the vault is not open, so the secrets were not checked'] : [];
    const folders = await folderWarnings(domains, [...hub.nodes.values()].filter((n) => n.online), ask);
    return { file, domains, warnings: [...nameWarnings(domains, { ...hub.domains.names(), secrets }), ...unchecked, ...folders] };
  }, true);
}
