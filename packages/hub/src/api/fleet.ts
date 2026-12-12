// The fleet-wide routes: who am I, the whole fleet state, a node's workdir listing (git repos first) and the audit log.
import type { Hub } from '../fleet/index.ts';
import { str } from './common.ts';
import type { Router } from './router.ts';

export function fleetRoutes(r: Router, hub: Hub): void {
  r.route('GET', '/api/me', (c) => ({ actor: c.actor }));
  r.route('GET', '/api/fleet', () => hub.state());
  r.route('GET', '/api/workdirs', async (c) => hub.rpc(str(c.url.searchParams.get('nodeId'), 'nodeId'), 'workdirs.list', { query: c.url.searchParams.get('q') ?? '' }));
  r.route('GET', '/api/audit', (c) => ({ events: hub.db.auditEvents(Number(c.url.searchParams.get('limit') ?? 200)) }));
}
