// The domains' routes (A-14, ADR-021, docs/spec.md «Domains»): the owner reads what the hub took from their file and what is
// not right about it now, and takes back the domain a mistake in it gave a session. Owner only: the first names vault secrets
// the supervisor may not know of, the second moves a conversation from one of the owner's lives to another. No route writes
// the file, nor names a session's domain. Each session's domain and the domains' names are in GET /api/fleet.
import type { DomainsReport } from '@fleet/protocol';
import { folderWarnings, nameWarnings, oneFolderAtATime, type AskLimits } from '../domains/index.ts';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { mustSession } from './common.ts';
import type { Router } from './router.ts';
import type { VaultDeps } from './vault.ts';

/**
 * How long the owner waits: for a computer to say what one folder is (past it, the report says which one it is still
 * looking for), and for one with many folders to be asked about them all.
 */
const ASK: AskLimits = { askMs: 5000, reportMs: 30_000 };
/** How long the hub waits for one answer, asking the computer nothing more: longer than Windows looks for a server that is off. */
const LOOK_MS = 60_000;

export function domainRoutes(r: Router, hub: Hub, { vault }: VaultDeps, limits = ASK): void {
  const ask = oneFolderAtATime(async (nodeId, cwd) => {
    try { return await hub.rpc(nodeId, 'workdirs.resolve', { cwd }, LOOK_MS); } catch (e) {
      // 400: the computer answered no, but for one that predates the call. Anything else: it went away or never answered. Both
      // of these said nothing of the folder.
      return e instanceof HttpError && e.status === 400 && !e.message.startsWith('unknown method ') ? { refused: e.message } : null;
    }
  }, limits);
  r.route('GET', '/api/domains', async (): Promise<DomainsReport> => {
    const { file, domains } = hub.domains.config;
    const secrets = vault ? new Set(vault.list().map((s) => s.name)) : undefined;
    const unchecked = !vault && domains.some((d) => d.secrets.length) ? ['the vault is not open, so the secrets were not checked'] : [];
    const folders = await folderWarnings(domains, [...hub.nodes.values()], ask);
    return { file, domains, warnings: [...nameWarnings(domains, { ...hub.domains.names(), secrets }), ...unchecked, ...folders, ...hub.domains.differing()] };
  }, true);
  r.route('DELETE', '/api/sessions/:id/domain', (c) => {
    const s = mustSession(hub, c.params[0]);
    if (s.role !== 'worker') throw new HttpError(409, 'only a worker has a domain');
    if (hub.handingOver) throw new HttpError(503, 'a new release of the hub is taking over; ask again in a moment');
    hub.domains.fromFile(s, c.actor);
    return s;
  }, true);
}
