// The hub's datastores' door (ADR-012): Datastores (MongoDB and Postgres with pgvector, opened lazily from the hub's
// configuration, their health asked with a short timeout and every error redacted), its answer's types, and the
// openers it uses (replaced by stand-ins in tests).
export { Datastores, REAL_OPENERS, type DatastoresConfig, type DatastoresHealth, type PostgresHealth, type StoreHealth, type StoreOpeners } from './health.ts';
