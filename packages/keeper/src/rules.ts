// The keeper's decisions, as pure functions (ADR-006): which refs it accepts, what it tries to run at start, how long
// it waits before restarting a process that died, when a release that keeps dying goes back and to what, whether a new
// hub passed its canary, which release directories it may delete, what environment a build and a release get, and the numbers in its own.
import os from 'node:os';
import path from 'node:path';
import { CLAUDE_CREDENTIAL_ENV, numberEnv, type NumberRule } from '@fleet/protocol';

/** Which refs reach git: the channel's own rule, so the hub refuses the same ones before asking (protocol keeper.ts). */
export { validRef } from '@fleet/protocol';

/**
 * Why fleet-keeper will not run on this platform, or null. Windows: npm links the workspace packages there with
 * absolute junctions, so a release would run another tree's packages, and every release would fail after its npm ci.
 */
export function unsupportedPlatform(platform: string): string | null {
  return platform === 'win32'
    ? 'fleet-keeper does not run on Windows (npm links the workspace packages there with absolute junctions, so a release would run the checkout\'s code). Run the hub and the node from the checkout: docs/hosting.md.'
    : null;
}

/** What to run at start, in order: the committed release, the one before it, then the source checkout (null). */
export function startChain(current: string | null, previous: string | null): Array<string | null> {
  const out: Array<string | null> = [current];
  if (previous !== current) out.push(previous);
  if (!out.includes(null)) out.push(null);
  return out;
}

/** The wait before restarting a process after its nth consecutive failure: 1 s, doubling, at most 30 s. */
export function restartDelay(failures: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(0, failures - 1));
}

/**
 * A node that exits with code 3 found its data dir held by a node whose keeper is gone (killed hard, SIGKILL): that
 * node stops within ~25 s, so this one is started again for a minute from the first such exit; held still, the keeper
 * stops. (Exit code 2, bad configuration or a second keeper for the node, is never started again.)
 */
export function startAgainAfterRefusal(firstRefusedAt: number, now: number, windowMs = 60_000): boolean {
  return now - firstRefusedAt < windowMs;
}

/** Three exits within two minutes: this release cannot stay up. */
export function crashLoop(exits: number[], now: number, windowMs = 120_000, limit = 3): boolean {
  return exits.filter((t) => now - t <= windowMs).length >= limit;
}

/**
 * A release that keeps dying goes back to the one before it, if that one is built here, else to the source checkout.
 * The broken one is forgotten (previous: null), so two broken releases never take turns forever.
 */
export function afterCrashLoop(previous: string | null, ready: (release: string) => boolean): { run: string | null; save: { current: string | null; previous: null } } {
  const run = previous && ready(previous) ? previous : null;
  return { run, save: { current: run, previous: null } };
}

/** Variables a build may see: what git, npm and node need to run and reach the network, nothing else. */
const BUILD_VARS = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|TMP|TEMP|LANG|LC_[A-Z]+|TERM|SSH_AUTH_SOCK|GIT_SSH|GIT_SSH_COMMAND|GIT_SSL_CAINFO|HTTPS?_PROXY|https?_proxy|NO_PROXY|no_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR|npm_config_[A-Za-z_]+|NPM_CONFIG_[A-Za-z_]+|XDG_[A-Z_]+|SystemRoot|ComSpec|PATHEXT|APPDATA|LOCALAPPDATA|USERPROFILE|ProgramData)$/;
/** Never, whatever its name matches above: anything that reads like a credential. */
const SECRET_NAME = /AUTH|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|_KEY$|^KEY|APIKEY/i;
const SSH_VARS = new Set(['SSH_AUTH_SOCK', 'GIT_SSH', 'GIT_SSH_COMMAND']);

/**
 * The environment of a release's build (git, tar, npm ci and its install scripts, the web build): an allowlist, so no
 * Claude, Gemini or Fleet credential in the keeper's own environment reaches code from the commit (P-3). Git never
 * prompts; ssh never asks. Only git itself (`forGit`) gets the ssh agent: npm's install scripts and the web build are
 * code from the commit, and the owner's ssh keys are not theirs to use.
 */
export function buildEnv(env: NodeJS.ProcessEnv, forGit = false): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || !BUILD_VARS.test(k)) continue;
    if (SSH_VARS.has(k)) { if (forGit) out[k] = v; } // SSH_AUTH_SOCK is a socket's path, not a secret: git needs it
    else if (!SECRET_NAME.test(k)) out[k] = v;
  }
  out.GIT_TERMINAL_PROMPT = '0';
  if (forGit) out.GIT_SSH_COMMAND = out.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes';
  // History is what the commits say: no replace refs and no grafts, which anything in the repository could add.
  out.GIT_NO_REPLACE_OBJECTS = '1';
  out.GIT_GRAFT_FILE = os.devNull;
  return out;
}

/**
 * The environment of the hub or node a keeper runs: its own (they need their FLEET_* settings, and the hub its Gemini
 * key) without Claude's credentials, and the keeper channel's two variables. Given the `root` it runs from, tsx reads
 * that root's tsconfig.json: it would otherwise find the one above the working folder, the checkout's.
 */
export function childEnv(env: NodeJS.ProcessEnv, release: string | null, root?: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !CLAUDE_CREDENTIAL_ENV.includes(k)) out[k] = v;
  out.FLEET_KEEPER = '1';
  out.FLEET_RELEASE = release ?? '';
  if (root) out.TSX_TSCONFIG_PATH = path.join(root, 'tsconfig.json');
  return out;
}

/**
 * The numbers the keeper reads itself: the port it holds for the hub, and how long it watches a release before it commits it. One that
 * makes no sense is said and its default holds: a watch that is no number would end at once, and commit whatever starts.
 */
export function keeperNumbers(env: NodeJS.ProcessEnv, log: (line: string) => void): { port: number; watchMs: number } {
  const read = (name: string, rule: NumberRule) => numberEnv(env, name, rule, (what) => log(`${what}: using the default`));
  return {
    port: read('FLEET_HUB_PORT', { min: 0, max: 65_535, whole: true }) ?? 7300,
    watchMs: read('FLEET_KEEPER_WATCH_MS', { min: 500, max: 3_600_000, whole: true, unit: 'ms' }) ?? 15_000,
  };
}

/** What a hub says about itself when asked (`health?`). */
export interface HubHealth { ok: boolean; detail: string; nodes?: string[]; restarting?: string[] }

/**
 * The hub canary: the new hub answers its health check and has every node the old hub had before the switch. `slow`:
 * every node still missing is one that said it is restarting into a release of its own, so it gets longer.
 */
export function hubVerdict(before: string[], after: HubHealth, restarting: string[] = []): { ok: boolean; reason: string; slow?: boolean } {
  if (!after.ok) return { ok: false, reason: `the new hub is not healthy: ${after.detail || 'no answer'}` };
  const linked = new Set(after.nodes ?? []);
  const missing = before.filter((id) => !linked.has(id));
  if (missing.length) {
    // A node restarting into a release of its own (a rollout under way) is gone for its start, maybe a rollback too.
    const own = new Set(restarting);
    const slow = missing.every((id) => own.has(id));
    return { ok: false, slow, reason: `${missing.length} of ${before.length} node(s) did not reconnect to the new hub${slow ? ' (restarting into a release of their own)' : ''}` };
  }
  return { ok: true, reason: `${linked.size} node(s) linked` };
}

/** Release directories to delete: every one not in use, past the `keep` newest. */
export function releasesToDelete(dirs: Array<{ name: string; mtimeMs: number }>, inUse: Set<string>, keep = 3): string[] {
  return [...dirs]
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .filter((d, i) => i >= keep && !inUse.has(d.name))
    .map((d) => d.name);
}

/** A release, as people read it: its first 12 characters, or "source" for the checkout the keeper runs from. */
export function label(release: string | null): string {
  return release ? release.slice(0, 12) : 'source';
}
