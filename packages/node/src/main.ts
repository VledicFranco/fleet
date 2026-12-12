// fleet-node's entry: configuration from the environment (docs/spec.md «Configuration»), the Daemon started, and a
// graceful stop on SIGINT, SIGTERM or SIGHUP (a second signal, or 20 s, kills the sessions at once).
import os from 'node:os';
import path from 'node:path';
import { Daemon } from './daemon/index.ts';

const env = process.env;
const name = env.FLEET_NODE_NAME ?? os.hostname().split('.')[0];
const cfg = {
  name,
  dataDir: path.resolve(env.FLEET_NODE_DATA ?? path.join(os.homedir(), '.fleet', 'node')),
  hubUrl: env.FLEET_HUB_URL ?? 'ws://127.0.0.1:7300',
  nodeToken: env.FLEET_NODE_TOKEN ?? '',
  roots: (env.FLEET_ROOTS ?? os.homedir()).split(',').map((s) => s.trim()).filter(Boolean),
  claudeBin: env.FLEET_CLAUDE_BIN ?? 'claude',
  maxSessions: Number(env.FLEET_MAX_SESSIONS ?? 8),
  accountTemplate: env.FLEET_ACCOUNT_TEMPLATE ?? null,
  heartbeatMs: Math.max(100, Number(env.FLEET_HEARTBEAT_MS ?? 15_000)),
  version: '0.1.0',
};
if (!cfg.nodeToken) { console.error('[fleet-node] FLEET_NODE_TOKEN is required (see the hub secrets file)'); process.exit(2); }

/** A graceful stop that takes longer than this (a stuck session) is finished with SIGKILL. */
const SHUTDOWN_DEADLINE_MS = 20_000;
const daemon = new Daemon(cfg);

let stopping = false;
const stop = async (why: string, code: number) => {
  if (stopping) {
    // Second Ctrl-C (or a signal during a fatal-error stop): do not wait for the sessions.
    console.error(`[fleet-node] ${why} again: killing sessions now`);
    daemon.forceKill();
    process.exit(code || 1);
  }
  stopping = true;
  console.log(`[fleet-node] ${why}: stopping sessions (they resume on next start)`);
  const watchdog = setTimeout(() => {
    console.error(`[fleet-node] sessions did not stop within ${SHUTDOWN_DEADLINE_MS / 1000}s: killing them`);
    daemon.forceKill();
    process.exit(code || 1);
  }, SHUTDOWN_DEADLINE_MS);
  watchdog.unref();
  await daemon.shutdown();
  process.exit(code);
};

// SIGHUP: the terminal running the node was closed.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => void stop(sig, 0));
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
  process.exit(1);
}
console.log(`[fleet-node] ${name} (${daemon.nodeId}) up · data=${cfg.dataDir} · hub=${cfg.hubUrl} · claude=${daemon.claudeVersion ?? 'not found'} · roots=${daemon.roots.join(',')}`);
if (!daemon.claudeVersion) console.error(`[fleet-node] warning: \`${cfg.claudeBin} --version\` failed; sessions will not start until FLEET_CLAUDE_BIN points at Claude Code`);
