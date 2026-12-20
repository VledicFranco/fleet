// The node's resources door (O-12): what each session takes (its claude and everything it started), sent to the hub
// every few seconds, and the owner's limit on their memory together (FLEET_MAX_MEMORY_MB), past which no new work starts.
export { ResourceWatch, type ResourceHost } from './watch.ts';
export { memoryLimitOf, type MemoryLimit } from './rules.ts';
export { systemReader } from './system.ts';
export type { MachineUse, ProcUse, ResourceReader } from './port.ts';
