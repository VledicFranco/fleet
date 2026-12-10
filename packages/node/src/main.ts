// fleet-node entry: configuration from environment (see docs/spec.md).
import os from 'node:os';
import path from 'node:path';
import { Daemon } from './daemon.ts';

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
  version: '0.1.0',
};
if (!cfg.nodeToken) { console.error('[fleet-node] FLEET_NODE_TOKEN is required (see the hub secrets file)'); process.exit(2); }

const daemon = new Daemon(cfg);
await daemon.start();
console.log(`[fleet-node] ${name} (${daemon.nodeId}) up · data=${cfg.dataDir} · hub=${cfg.hubUrl} · claude=${daemon.claudeVersion ?? 'not found'} · roots=${daemon.roots.join(',')}`);

let stopping = false;
const stop = async (sig: string) => {
  if (stopping) return;
  stopping = true;
  console.log(`[fleet-node] ${sig}: stopping sessions (they resume on next start)`);
  await daemon.shutdown();
  process.exit(0);
};
process.on('SIGINT', () => void stop('SIGINT'));
process.on('SIGTERM', () => void stop('SIGTERM'));
