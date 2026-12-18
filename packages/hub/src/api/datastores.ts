// The datastores' route (ADR-012, docs/spec.md «Datastores»): the owner asks whether the master's MongoDB and Postgres
// are configured and answering. Never a connection string, a user name or a password in the answer.
import type { DatastoresHealth } from '../datastores/index.ts';
import type { Router } from './router.ts';

/** What the route needs: the hub's Datastores, or a stand-in. */
export interface DatastoresDeps { health(): Promise<DatastoresHealth> }
export const NO_DATASTORES: DatastoresDeps = {
  health: async () => ({ mongo: { configured: false, ok: false }, postgres: { configured: false, ok: false } }),
};

export function datastoreRoutes(r: Router, deps: DatastoresDeps): void {
  r.route('GET', '/api/datastores', () => deps.health(), true);
}
