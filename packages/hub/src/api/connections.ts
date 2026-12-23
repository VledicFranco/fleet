// The routes of the owner's accounts as one list (E-5, ADR-031, docs/spec.md «Connections»): the owner and the supervisor
// read it, whole or of one domain; only the owner adds an account in a browser, changes one or removes any. An account of a
// plugin is added and changed by the plugins' routes. Audited by ids, kind, domain and which of its texts changed: never the
// name or what it is for.
import type { BrowserAccounts, Connections } from '../connections/index.ts';
import type { Hub } from '../fleet/index.ts';
import type { Router } from './router.ts';

export function connectionRoutes(r: Router, hub: Hub, all: Connections, browser: BrowserAccounts): void {
  r.route('GET', '/api/connections', (c) => all.list(c.url.searchParams.get('domain') ?? undefined));
  r.route('POST', '/api/connections', (c) => {
    const { id, kind, domain } = browser.add(c.body);
    hub.audit(c.actor, 'connection.add', {}, { connection: id, kind, domain });
    return { id };
  }, true);
  r.route('POST', '/api/connections/:id', (c) => {
    const { account: { id, kind, domain }, changed, moved } = browser.change(c.params[0], c.body);
    hub.audit(c.actor, 'connection.update', {}, { connection: id, kind, domain, ...(changed.length ? { changed } : {}), ...(moved.length ? { moved } : {}) });
    return { ok: true };
  }, true);
  r.route('DELETE', '/api/connections/:id', async (c) => {
    const { account: { id, kind, domain, reach }, closed } = await all.remove(c.params[0]);
    // As the plugins' own route says it: one act has one name in the log.
    if (reach.by === 'plugin') hub.audit(c.actor, 'plugin.remove', {}, { connection: id });
    else hub.audit(c.actor, 'connection.remove', {}, { connection: id, kind, domain });
    if (closed) hub.audit(c.actor, 'vault.profile', { nodeId: closed.nodeId }, { name: closed.name, agents: false });
    return { ok: true };
  }, true);
}
