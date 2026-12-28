// The fleet-wide routes: who am I, the whole fleet state, a node's workdir listing (git repos first) and the audit log.
import type { Hub } from '../fleet/index.ts';
import { countUnfilteredRead, eventsFor, keptFrom, limitParam, str } from './common.ts';
import type { Router } from './router.ts';
import type { ShownQuestions } from './shown.ts';

export function fleetRoutes(r: Router, hub: Hub, shown: ShownQuestions): void {
  r.route('GET', '/api/me', (c) => ({ actor: c.actor }));
  // Workers' words are in it, each session's question among them. Counted before the state is read, so its events tell of it.
  r.route('GET', '/api/fleet', (c) => {
    countUnfilteredRead(hub, c, 'GET /api/fleet', shown, hub.sessions.values());
    const st = hub.state(keptFrom(c.actor));
    return { ...st, events: eventsFor(c.actor, st.events) };
  });
  r.route('GET', '/api/workdirs', async (c) => hub.rpc(str(c.url.searchParams.get('nodeId'), 'nodeId'), 'workdirs.list', { query: c.url.searchParams.get('q') ?? '' }));
  r.route('GET', '/api/audit', (c) => ({ events: eventsFor(c.actor, hub.db.auditEvents(limitParam(c, 200))) }));
}
