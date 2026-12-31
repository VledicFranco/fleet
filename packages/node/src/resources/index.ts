// The node's resources door (O-12): what each session takes (its claude and everything it started), sent to the hub
// every few seconds, and the owner's limits as they wrote them (FLEET_MAX_SESSIONS, FLEET_MAX_MEMORY_MB): past the one on their memory
// together, or with one that cannot be read, no new work starts.
// Its reading of every process also tells workdirs/git.ts, on Windows, which processes a git it ends started, and presence/ which
// of the owner's programs run.
export { ResourceWatch, type ResourceHost } from './watch.ts';
export { limitsOf, mb, memoryLimitOf, type MemoryLimit } from './rules.ts';
export { systemReader } from './system.ts';
export { windowsStarted } from './windows.ts';
export type { MachineUse, ProcUse, ReadingListener, ResourceReader } from './port.ts';
