// fleet-hub's entry: its configuration (config.ts), the store, auth, the Hub, its parts (parts.ts) and features
// (api/features.ts) and the server wired together, and a clean shutdown on SIGINT, SIGTERM, SIGHUP or a fatal error. Run
// by fleet-keeper (ADR-006), it serves the connections the keeper hands it instead of listening on the public port.
import type { AddressInfo } from 'node:net';
import { webBuildId, webDistDir } from '@fleet/web';
import { allowedHosts, loadSecrets, Auth } from './auth/index.ts';
import { closeServer, createServer, Features, hubFeatures } from './api/index.ts';
import { readHubEnv } from './config.ts';
import { Hub } from './fleet/index.ts';
import { attachKeeper } from './keeper/index.ts';
import { openParts } from './parts.ts';
import { strayed } from './plugins/index.ts';
import { Db } from './store/index.ts';

const config = readHubEnv(process.env, typeof process.send === 'function');
const { host, port, dataDir, release } = config;
const { secrets, created, file } = loadSecrets(dataDir, config.env);
const db = new Db(dataDir);
const hub = new Hub(db, { ...config.hub, webBuild: () => webBuildId(webDistDir) });
const browserHosts = allowedHosts(config.env, config.publicUrl);
for (const e of browserHosts.unreadable) console.warn(`[fleet-hub] FLEET_HUB_ALLOWED_HOSTS: "${e}" names no host; ignored`);
const auth = new Auth(secrets, browserHosts.hosts);
const { parts, more } = openParts(hub, config, auth.apiTokenForSupervisor());
const features = new Features([...hubFeatures(hub, parts), ...more]);
const server = createServer({ hub, auth, webDir: webDistDir, features: features.list, grants: parts.vault.grants });

/** A response still being sent when the hub stops gets this long to finish (a second signal stops it at once). */
const DRAIN_MS = 5000;
/** A part that closes slowly (a store that hangs) does not hold the exit longer than this. */
const CLOSE_MS = 1000;
let stopping = false;
const stop = (why: string, code: number) => {
  if (stopping) process.exit(code || 1);
  stopping = true;
  if (why) console.log(`[fleet-hub] ${why}: shutting down`);
  // Nodes keep their sessions running and redial; browsers reconnect. Only the hub's own resources need closing.
  features.stop(code !== 0);
  try { hub.closeAll(); } catch { /* best effort */ }
  void closeServer(server, DRAIN_MS).then(() => features.close(CLOSE_MS)).finally(() => {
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
  if (created) console.log(`[fleet-hub] secrets written to ${file} (node token, API token, owner token)`);
  features.start();
};
if (config.underKeeper) {
  // The keeper owns the public port and hands connections over; this private loopback port is where it probes the hub.
  const fleetKeeper = attachKeeper(hub, server, process, { serve: () => features.serve(), standby: () => features.standby() });
  process.on('disconnect', () => stop('the keeper went away', 0));
  // A keeper gone while this hub was still loading: 'disconnect' has fired already and will not again.
  if (!process.connected) stop('the keeper went away while this hub was starting', 0);
  server.listen(0, '127.0.0.1', () => {
    const p = (server.address() as AddressInfo).port;
    started(`run by fleet-keeper for http://${host}:${port} (probe port ${p})`);
    fleetKeeper.ready(p);
  });
} else {
  server.listen(port, host, () => {
    started(`listening on http://${host}:${port}`);
    hub.budget.serving(); // the supervisor's workers on nodes the hub before this one had linked (V-4)
    hub.resumePending(); // rotations a hub before this one (a crash, a restart) did not finish resuming
    features.serve();
  });
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => stop(sig, 0));
// A plugin's error that nobody waited for is told under its name, and costs its call alone: never the hub, nor its words here.
process.on('uncaughtException', (e) => {
  if (strayed(e, true)) return;
  console.error('[fleet-hub] fatal error:', e);
  stop('fatal error', 1);
});
process.on('unhandledRejection', (e) => { if (!strayed(e, false)) console.error('[fleet-hub] unhandled rejection:', e); });
