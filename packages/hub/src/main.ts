// fleet-hub's entry: configuration from the environment (docs/spec.md «Configuration»), the store, auth, the Hub
// and its server wired together, and a clean shutdown on SIGINT, SIGTERM, SIGHUP or a fatal error. Run by fleet-keeper
// (ADR-006), it serves the connections the keeper hands it instead of listening on the public port.
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { webBuildId, webDistDir } from '@fleet/web';
import { createGemini, DEFAULT_VOICE } from '@fleet/gemini';
import { loadSecrets, Auth } from './auth/index.ts';
import { Db } from './store/index.ts';
import { Hub } from './fleet/index.ts';
import { closeServer, createServer } from './api/index.ts';
import { attachKeeper } from './keeper/index.ts';
import { MediaStore } from './lysica/index.ts';

const env = process.env;
const underKeeper = env.FLEET_KEEPER === '1' && typeof process.send === 'function';
const release = underKeeper && env.FLEET_RELEASE ? env.FLEET_RELEASE : null;
// Not inherited by anything this hub starts: those are not run by the keeper.
delete env.FLEET_KEEPER;
delete env.FLEET_RELEASE;
if (underKeeper) delete env.TSX_TSCONFIG_PATH; // Fleet's own tsconfig, read by tsx at the start (childEnv)
const port = Number(env.FLEET_HUB_PORT ?? 7300);
const host = env.FLEET_HUB_HOST ?? '127.0.0.1';
const dataDir = path.resolve(env.FLEET_HUB_DATA ?? path.join(os.homedir(), '.fleet', 'hub'));
const { secrets, created, file } = loadSecrets(dataDir, env);
const db = new Db(dataDir);
const hub = new Hub(db, {
  publicUrl: env.FLEET_HUB_PUBLIC_URL ?? `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`,
  allowedPermissionModes: (env.FLEET_ALLOWED_PERMISSION_MODES ?? 'default,acceptEdits,plan,auto,dontAsk').split(',').map((s) => s.trim()),
  rotateResumePrompt: env.FLEET_ROTATE_RESUME_PROMPT ?? 'continue',
  humanActiveMs: Number(env.FLEET_HUMAN_ACTIVE_MS ?? 10_000),
  heartbeatMs: Math.max(100, Number(env.FLEET_HEARTBEAT_MS ?? 15_000)),
  release,
  releaseBranch: env.FLEET_RELEASE_BRANCH || 'origin/main',
  webBuild: () => webBuildId(webDistDir),
});
// Lysica's studio and voice (ADR-005): Gemini when the owner gave the hub a key, her pictures under the data dir.
const gemini = env.GEMINI_API_KEY ? createGemini({ apiKey: env.GEMINI_API_KEY, baseUrl: env.FLEET_GEMINI_BASE_URL || undefined }) : null;
const lysica = { gemini, media: new MediaStore(path.join(dataDir, 'lysica', 'media'), db), voice: env.FLEET_LYSICA_VOICE || DEFAULT_VOICE };
const server = createServer(hub, new Auth(secrets), webDistDir, lysica);

/** A response still being sent when the hub stops gets this long to finish (a second signal stops it at once). */
const DRAIN_MS = 5000;
let stopping = false;
const stop = (why: string, code: number) => {
  if (stopping) process.exit(code || 1);
  stopping = true;
  if (why) console.log(`[fleet-hub] ${why}: shutting down`);
  // Nodes keep their sessions running and redial; browsers reconnect. Only the hub's own resources need closing.
  try { hub.closeAll(); } catch { /* best effort */ }
  void closeServer(server, DRAIN_MS).finally(() => {
    try { db.close(); } catch { /* already closed */ }
    process.exit(code);
  });
};

server.on('error', (e: NodeJS.ErrnoException) => {
  const msg = e.code === 'EADDRINUSE' ? `port ${port} on ${host} is already in use (another hub running? set FLEET_HUB_PORT)` : e.message;
  console.error(`[fleet-hub] cannot listen: ${msg}`);
  stop('', 1);
});
const started = (where: string) => {
  console.log(`[fleet-hub] ${where} · data=${dataDir}${release ? ` · release ${release.slice(0, 12)}` : ''}`);
  if (created) console.log(`[fleet-hub] secrets written to ${file} (owner password, node token, API token)`);
  if (!gemini) console.log('[fleet-hub] no GEMINI_API_KEY: Lysica works, without her studio and voice');
};
if (underKeeper) {
  // The keeper owns the public port and hands connections over; this private loopback port is where it probes the hub.
  const keeper = attachKeeper(hub, server, process);
  process.on('disconnect', () => stop('the keeper went away', 0));
  // A keeper gone while this hub was still loading: 'disconnect' has fired already and will not again.
  if (!process.connected) stop('the keeper went away while this hub was starting', 0);
  server.listen(0, '127.0.0.1', () => {
    const p = (server.address() as AddressInfo).port;
    started(`run by fleet-keeper for http://${host}:${port} (probe port ${p})`);
    keeper.ready(p);
  });
} else {
  server.listen(port, host, () => {
    started(`listening on http://${host}:${port}`);
    hub.resumePending(); // rotations a hub before this one (a crash, a restart) did not finish resuming
  });
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => stop(sig, 0));
process.on('uncaughtException', (e) => {
  console.error('[fleet-hub] fatal error:', e);
  stop('fatal error', 1);
});
process.on('unhandledRejection', (e) => { console.error('[fleet-hub] unhandled rejection:', e); });
