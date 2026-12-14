// The node's store door: what it keeps in its data dir: state.json (accounts and sessions to resume), node.lock (one
// daemon per data dir) and procs.json (what each claude started, for cleanup after a crash).
export { loadState, saveState, type PersistedSession, type PersistedState } from './state.ts';
export { DataDirInUse, DataDirLock, lockHolder, type LockRecord } from './lock.ts';
export { readProcs, writeProcs, type ProcRegistry } from './procs.ts';
