// The node's configuration from the environment (docs/spec.md «Configuration»), read once by main.ts. It is the owner's, as main.ts is
// (docs/standards/autonomous-lane.md §2): its data dir, its roots, its hub and token, and which binary every worker is (P-4).
import os from 'node:os';
import path from 'node:path';
import { numberEnv } from '@fleet/protocol';
import { USAGE_CHECK_MS } from './accounts/index.ts';
import type { DaemonConfig } from './daemon/index.ts';
import { limitsOf } from './resources/index.ts';

/** Each reading starts a `claude`: an interval shorter than this is a mistake (15 meant as minutes), never what the owner wants of it. */
const USAGE_CHECK_LEAST_MS = 3000;

/** What the owner's settings make of a daemon, and each that makes no sense, for the log: its default holds then, but for a limit, which lets nothing new start. */
export function configFrom(env: Readonly<Record<string, string | undefined>>): { settings: Omit<DaemonConfig, 'version' | 'release' | 'keeper' | 'onTrial'>; problems: string[] } {
  const problems: string[] = [];
  /** A setting in ms; undefined where it is unset, or is none. */
  const ms = (key: string, min: number) => numberEnv(env, key, { min, max: 3_600_000, whole: true, unit: 'ms' }, (what) => problems.push(`${what}: using the default`));
  // Named one by one: what else resources/ might hand back sets nothing here.
  const { maxSessions, memoryLimit, problems: unreadable } = limitsOf(env);
  const settings = {
    name: env.FLEET_NODE_NAME ?? os.hostname().split('.')[0],
    dataDir: path.resolve(env.FLEET_NODE_DATA ?? path.join(os.homedir(), '.fleet', 'node')),
    hubUrl: env.FLEET_HUB_URL ?? 'ws://127.0.0.1:7300',
    nodeToken: env.FLEET_NODE_TOKEN ?? '',
    roots: (env.FLEET_ROOTS ?? os.homedir()).split(',').map((s) => s.trim()).filter(Boolean),
    claudeBin: env.FLEET_CLAUDE_BIN ?? 'claude',
    maxSessions,
    memoryLimit,
    accountTemplate: env.FLEET_ACCOUNT_TEMPLATE ?? null,
    heartbeatMs: ms('FLEET_HEARTBEAT_MS', 100) ?? 15_000,
    firstPromptMs: ms('FLEET_FIRST_PROMPT_MS', 1000),
    usageCheckMs: (env.FLEET_USAGE_CHECK_MS?.trim() === '0' ? 0 : ms('FLEET_USAGE_CHECK_MS', USAGE_CHECK_LEAST_MS)) ?? USAGE_CHECK_MS,
    browser: env.FLEET_BROWSER?.trim() || null,
    noSessionBrowser: env.FLEET_SESSION_BROWSER?.trim().toLowerCase() === 'off',
  };
  return { settings, problems: [...problems, ...unreadable] };
}
