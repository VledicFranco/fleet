// What the owner sets for a node (docs/spec.md «Configuration», read from the environment by main.ts). What its keeper
// hands it (its release, a trial) is added by daemon.ts's DaemonConfig.
export interface NodeSettings {
  name: string;
  dataDir: string;
  hubUrl: string;
  nodeToken: string;
  roots: string[];
  claudeBin: string;
  /** FLEET_CLAUDE_MAJORS: major versions of Claude Code the owner accepts besides the ones this Fleet knows (O-3). */
  claudeMajors?: number[];
  maxSessions: number;
  accountTemplate?: string | null;
  version: string;
  /** Hub link keep-alive: ping interval; a link silent for two intervals is dropped and redialled. */
  heartbeatMs?: number;
  /** FLEET_BROWSER: the browser a session's `@playwright/mcp` runs (ADR-010); null for its default. */
  browser?: string | null;
}
