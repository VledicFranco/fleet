// What every session and every node takes now (O-12): memory and CPU as the nodes last measured them. The owner and the
// supervisor may read it; nothing here is written or audited.
import type { Hub } from '../fleet/index.ts';
import type { Router } from './router.ts';

export function resourceRoutes(r: Router, hub: Hub): void {
  r.route('GET', '/api/resources', () => ({ nodes: hub.resources.latest() }));
}
