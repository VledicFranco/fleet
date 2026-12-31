// How a daemon is set up: built from the environment by ../config.ts (docs/spec.md «Configuration»), by hand in tests.
import type { MemoryLimit } from '../resources/index.ts';
import type { Attach } from '../browser/index.ts';
import type { KeeperPort } from './update.ts';

export interface DaemonConfig {
  name: string;
  dataDir: string;
  hubUrl: string;
  nodeToken: string;
  roots: string[];
  claudeBin: string;
  maxSessions: number;
  accountTemplate?: string | null;
  version: string;
  /** Hub link keep-alive: ping interval; a link silent for two intervals is dropped and redialled. */
  heartbeatMs?: number;
  /** FLEET_FIRST_PROMPT_MS: how long a spawn's first prompt waits for its session to be idle, and then for its prompt box; absent, five minutes (session/first-prompt.ts). */
  firstPromptMs?: number;
  /** The release this daemon runs (ADR-006), or null for a source checkout. */
  release?: string | null;
  /** The keeper that runs this daemon, if one does: it builds releases and restarts the node into them. */
  keeper?: KeeperPort | null;
  /**
   * A new release in its keeper's canary: until it is committed, a resumed session that dies unasked stays saved as it
   * was, so that the release before, started again on a rollback, resumes it.
   */
  onTrial?: boolean;
  /** FLEET_MAX_MEMORY_MB: the memory all sessions may take together; past it no new worker starts (O-12). Absent: no limit. */
  memoryLimit?: MemoryLimit;
  /** FLEET_USAGE_CHECK_MS: how often each account's usage is read by itself (ADR-047); absent or 0: only when asked. */
  usageCheckMs?: number;
  /** FLEET_BROWSER: the browser a session's `@playwright/mcp` runs (ADR-010); null for its default. */
  browser?: string | null;
  /** FLEET_SESSION_BROWSER is `off`: a session has a browser only when it was asked with one (ADR-040). Absent: every worker and the supervisor have one. */
  noSessionBrowser?: boolean;
  /** How the node attaches to a session's running browser; absent, Playwright's own client (browser/playwright.ts). A stand-in in tests. */
  attachBrowser?: Attach;
}
