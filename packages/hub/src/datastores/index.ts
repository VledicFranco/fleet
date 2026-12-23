// The hub's datastores' door (ADR-012): Datastores (MongoDB and Postgres with pgvector, opened lazily from the hub's
// configuration, their health asked with a short timeout and every error redacted), its answer's type, and the
// port of its openers (stand-ins in tests).
export { Datastores, type DatastoresHealth, type StoreOpeners } from './health.ts';
