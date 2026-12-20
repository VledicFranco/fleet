// fleet-node's entry: configuration from the environment (docs/spec.md «Configuration»), the Daemon started, and a
// graceful stop on SIGINT, SIGTERM or SIGHUP (a second signal, or 20 s, kills the sessions at once). Run by fleet-keeper
// (ADR-006), it can update itself: it stops with its sessions saved and the keeper starts the new release.
import os from 'node:os';
import path from 'node:path';
import { Daemon } from './daemon/index.ts';
import { KeeperChannel } from './keeper/index.ts';
import { NODE_EXIT_HELD, NODE_EXIT_REFUSED } from '@fleet/protocol';
import { exitAfterKill } from '@fleet/terminal';
import { DataDirInUse } from './store/index.ts';
import { parseMajors } from '@fleet/claude';

const env = process.env;
const underKeeper = env.FLEET_KEEPER === '1' && typeof process.send === 'function';
const release = underKeeper && env.FLEET_RELEASE ? env.FLEET_RELEASE : null;
const onTrial = underKeeper && env.FLEET_KEEPER_CANARY === '1';
// Not inherited by the sessions or anything they start: those are not run by the keeper.
delete env.FLEET_KEEPER;
delete env.FLEET_RELEASE;
delete env.FLEET_KEEPER_CANARY;
// Fleet's own tsconfig, which tsx read at the start (childEnv): a session's tsx must find its project's.
if (underKeeper) delete env.TSX_TSCONFIG_PATH;
const keeper = underKeeper ? new KeeperChannel(process, (to) => void stop(`restarting into release ${to.slice(0, 12)}`, 0)) : null;
const name = env.FLEET_NODE_NAME ?? os.hostname().split('.')[0];
const accepted = parseMajors(env.FLEET_CLAUDE_MAJORS);
if (accepted.bad.length) console.error(`[fleet-node] FLEET_CLAUDE_MAJORS: ignored ${accepted.bad.join(', ')} (it takes major versions, such as 3)`);
const cfg = {
  name,
  dataDir: path.resolve(env.FLEET_NODE_DATA ?? path.join(os.homedir(), '.fleet', 'node')),
  hubUrl: env.FLEET_HUB_URL ?? 'ws://127.0.0.1:7300',
  nodeToken: env.FLEET_NODE_TOKEN ?? '',
  roots: (env.FLEET_ROOTS ?? os.homedir()).split(',').map((s) => s.trim()).filter(Boolean),
  claudeBin: env.FLEET_CLAUDE_BIN ?? 'claude',
  claudeMajors: accepted.majors,
  maxSessions: Number(env.FLEET_MAX_SESSIONS ?? 8),
  accountTemplate: env.FLEET_ACCOUNT_TEMPLATE ?? null,
  heartbeatMs: Math.max(100, Number(env.FLEET_HEARTBEAT_MS ?? 15_000)),
  browser: env.FLEET_BROWSER?.trim() || null,
  version: '0.1.0',
  release,
  keeper,
  onTrial,
};
if (!cfg.nodeToken) { console.error('[fleet-node] FLEET_NODE_TOKEN is required (see the hub secrets file)'); process.exit(NODE_EXIT_REFUSED); }

/** A graceful stop that takes longer than this (a stuck session) is finished with SIGKILL. */
const SHUTDOWN_DEADLINE_MS = 20_000;
const daemon = new Daemon(cfg);
keeper?.serve(daemon);

let stopping = false;
const stop = async (why: string, code: number) => {
  if (stopping) {
    // Second Ctrl-C (or a signal during a fatal-error stop): do not wait for the sessions.
    console.error(`[fleet-node] ${why} again: killing sessions now`);
    daemon.forceKill();
    exitAfterKill(code || 1);
  }
  stopping = true;
  console.log(`[fleet-node] ${why}: stopping sessions (they resume on next start)`);
  const watchdog = setTimeout(() => {
    console.error(`[fleet-node] sessions did not stop within ${SHUTDOWN_DEADLINE_MS / 1000}s: killing them`);
    daemon.forceKill();
    exitAfterKill(code || 1);
  }, SHUTDOWN_DEADLINE_MS);
  watchdog.unref();
  await daemon.shutdown();
  process.exit(code);
};

// SIGHUP: the terminal running the node was closed.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => void stop(sig, 0));
// The keeper went away: stop with the sessions saved; the next keeper resumes them.
if (underKeeper) process.on('disconnect', () => void stop('the keeper went away', 0));
// A keeper gone while this node was still loading: 'disconnect' has fired already and will not again.
if (underKeeper && !process.connected) void stop('the keeper went away while this node was starting', 0);
process.on('uncaughtException', (e) => {
  console.error('[fleet-node] fatal error:', e);
  void stop('fatal error', 1);
});
// A failed background task (a hook, a probe, a hub message) is logged; it must not take every session down with it.
process.on('unhandledRejection', (e) => { console.error('[fleet-node] unhandled rejection:', e); });

try {
  await daemon.start();
} catch (e) {
  console.error(`[fleet-node] cannot start: ${e instanceof Error ? e.message : e}`);
  await daemon.shutdown();
  // Another node on this data dir is configuration, like a missing token, which a keeper does not restart. One a
  // keeper killed hard left behind is still stopping, which a keeper tries again for a minute.
  process.exit(e instanceof DataDirInUse ? (e.orphaned ? NODE_EXIT_HELD : NODE_EXIT_REFUSED) : 1);
}
console.log(`[fleet-node] ${name} (${daemon.nodeId}) up · data=${cfg.dataDir} · hub=${cfg.hubUrl} · claude=${daemon.claudeVersion ?? 'not found'} · roots=${daemon.roots.join(',')}${release ? ` · release ${release.slice(0, 12)}` : ''}`);
if (!daemon.claudeVersion) console.error(`[fleet-node] warning: \`${cfg.claudeBin} --version\` said no version; unless FLEET_CLAUDE_BIN points at Claude Code, sessions will not start`);
