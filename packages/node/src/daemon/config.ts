// How a daemon is set up: read from the environment here for main.ts (docs/spec.md «Configuration»), by hand in tests.
import os from 'node:os';
import path from 'node:path';
import { numberEnv } from '@fleet/protocol';
import { USAGE_CHECK_MS } from '../accounts/index.ts';
import { limitsOf, type MemoryLimit } from '../resources/index.ts';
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

/** Each reading starts a `claude`: an interval shorter than this is a mistake (15 meant as minutes), never what the owner wants of it. */
const USAGE_CHECK_LEAST_MS = 3000;

/** What the owner's settings make of a daemon, and each that makes no sense, for the log: its default holds then, but for a limit, which lets nothing new start. */
export function configFrom(env: Readonly<Record<string, string | undefined>>): { settings: Omit<DaemonConfig, 'version' | 'release' | 'keeper' | 'onTrial'>; problems: string[] } {
  const problems: string[] = [];
  /** A setting in ms; undefined where it is unset, or is none. */
  const ms = (key: string, min: number) => numberEnv(env, key, { min, max: 3_600_000, whole: true, unit: 'ms' }, (what) => problems.push(`${what}: using the default`));
  const { problems: unreadable, ...limits } = limitsOf(env);
  const settings = {
    name: env.FLEET_NODE_NAME ?? os.hostname().split('.')[0],
    dataDir: path.resolve(env.FLEET_NODE_DATA ?? path.join(os.homedir(), '.fleet', 'node')),
    hubUrl: env.FLEET_HUB_URL ?? 'ws://127.0.0.1:7300',
    nodeToken: env.FLEET_NODE_TOKEN ?? '',
    roots: (env.FLEET_ROOTS ?? os.homedir()).split(',').map((s) => s.trim()).filter(Boolean),
    claudeBin: env.FLEET_CLAUDE_BIN ?? 'claude',
    ...limits,
    accountTemplate: env.FLEET_ACCOUNT_TEMPLATE ?? null,
    heartbeatMs: ms('FLEET_HEARTBEAT_MS', 100) ?? 15_000,
    firstPromptMs: ms('FLEET_FIRST_PROMPT_MS', 1000),
    usageCheckMs: (env.FLEET_USAGE_CHECK_MS?.trim() === '0' ? 0 : ms('FLEET_USAGE_CHECK_MS', USAGE_CHECK_LEAST_MS)) ?? USAGE_CHECK_MS,
    browser: env.FLEET_BROWSER?.trim() || null,
    noSessionBrowser: env.FLEET_SESSION_BROWSER?.trim().toLowerCase() === 'off',
  };
  return { settings, problems: [...problems, ...unreadable] };
}
