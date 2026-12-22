// The hub's configuration from the environment (docs/spec.md «Configuration»), read once. Its parts read their own keys in
// parts.ts, from the `env` handed on here. A value
// that makes no sense is said on stderr and replaced by its default; a limit on the supervisor is never lifted by a typo.
import os from 'node:os';
import path from 'node:path';
import { domainsOrExit } from './domains/index.ts';
import type { HubConfig } from './fleet/index.ts';
import { gateModeOf, limitFrom } from './rules/index.ts';

export interface HubEnv {
  env: NodeJS.ProcessEnv;
  /** Run by fleet-keeper (ADR-006). */
  underKeeper: boolean;
  release: string | null;
  host: string;
  port: number;
  dataDir: string;
  publicUrl: string;
  hub: Omit<HubConfig, 'webBuild'>;
}

const complain = (line: string) => console.error(`[fleet-hub] ${line}`);

/** The longest a Node.js timer waits: past it, as for a value that is no number, setInterval fires every millisecond. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** A numeric variable within [min, max] (a whole number when `whole`), else undefined with a warning: a typo never turns memory silently off. */
export function numberEnv(env: NodeJS.ProcessEnv, name: string, min: number, max: number, whole = false): number | undefined {
  const raw = env[name];
  if (raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  if (Number.isFinite(n) && n >= min && n <= max && (!whole || Number.isInteger(n))) return n;
  complain(`${name}=${raw} is not ${whole ? 'a whole number' : 'a number'} from ${min} to ${max}: using the default`);
  return undefined;
}

/** A limit on the supervisor (rules/budget.ts limitFrom): unset is none; a bad value warns and is 0. */
function limitEnv(env: NodeJS.ProcessEnv, name: string, max: number): number | undefined {
  const { limit, warning } = limitFrom(name, env[name], max);
  if (warning) complain(warning);
  return limit;
}

/**
 * Reads the configuration, and takes out of `env` what nothing this hub starts may inherit. A domains file with a mistake
 * ends the process here: main.ts calls this before it opens, writes or serves anything (ADR-021).
 */
export function readHubEnv(env: NodeJS.ProcessEnv, hasChannel: boolean): HubEnv {
  const underKeeper = env.FLEET_KEEPER === '1' && hasChannel;
  const release = underKeeper && env.FLEET_RELEASE ? env.FLEET_RELEASE : null;
  // Not inherited by anything this hub starts: those are not run by the keeper.
  delete env.FLEET_KEEPER;
  delete env.FLEET_RELEASE;
  if (underKeeper) delete env.TSX_TSCONFIG_PATH; // Fleet's own tsconfig, read by tsx at the start (childEnv)
  const port = Number(env.FLEET_HUB_PORT ?? 7300);
  const host = env.FLEET_HUB_HOST ?? '127.0.0.1';
  const publicUrl = env.FLEET_HUB_PUBLIC_URL || `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`;
  const dataDir = path.resolve(env.FLEET_HUB_DATA ?? path.join(os.homedir(), '.fleet', 'hub'));
  return {
    env, underKeeper, release, host, port, publicUrl, dataDir,
    hub: {
      publicUrl,
      domains: domainsOrExit(env.FLEET_DOMAINS, dataDir), // the owner's lives (A-14)
      allowedPermissionModes: (env.FLEET_ALLOWED_PERMISSION_MODES ?? 'default,acceptEdits,plan,auto,dontAsk').split(',').map((s) => s.trim()),
      // Unset: no cap per account (each node still has FLEET_MAX_SESSIONS). A bad value warns and leaves it uncapped.
      maxSessionsPerAccount: numberEnv(env, 'FLEET_MAX_SESSIONS_PER_ACCOUNT', 1, 1000, true),
      // The supervisor's budget (V-4); 0 forbids it. Unset: that limit caps nothing; a bad value warns and forbids (a typo
      // never lifts a limit the owner meant to set).
      supervisor: {
        workers: limitEnv(env, 'FLEET_SUPERVISOR_MAX_WORKERS', 1000),
        startsPerHour: limitEnv(env, 'FLEET_SUPERVISOR_STARTS_PER_HOUR', 10_000),
        studioPerDay: limitEnv(env, 'FLEET_SUPERVISOR_STUDIO_PER_DAY', 100_000),
      },
      rotateResumePrompt: env.FLEET_ROTATE_RESUME_PROMPT ?? 'continue',
      // A whole number: the hub hands it to every node with node.update, which refuses any other.
      humanActiveMs: numberEnv(env, 'FLEET_HUMAN_ACTIVE_MS', 0, LONGEST_TIMER_MS, true) ?? 10_000,
      heartbeatMs: Math.max(100, numberEnv(env, 'FLEET_HEARTBEAT_MS', 0, LONGEST_TIMER_MS) ?? 15_000),
      supervisorGate: gateModeOf(env.FLEET_SUPERVISOR_GATE),
      release,
      releaseBranch: env.FLEET_RELEASE_BRANCH || 'origin/main',
    },
  };
}
