// @fleet/terminal's door: the PTY port and its node-pty adapter, the headless screen mirror (snapshots, sequence
// numbers, screen text) and process-tree cleanup. Nothing here knows about Claude Code.
export * from './pty.ts';
export * from './proctree.ts';
export * from './mirror.ts';
export { exitAfterKill } from './winkill.ts';
