// fleet-hub entry: configuration from environment (see docs/spec.md).
import os from 'node:os';
import path from 'node:path';
import { webDistDir } from '@fleet/web';
import { loadSecrets, Auth } from './auth.ts';
import { Db } from './db.ts';
import { Hub } from './hub.ts';
import { createServer } from './server.ts';

const env = process.env;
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
});
const server = createServer(hub, new Auth(secrets), webDistDir);
server.listen(port, host, () => {
  console.log(`[fleet-hub] listening on http://${host}:${port} · data=${dataDir}`);
  if (created) console.log(`[fleet-hub] secrets written to ${file} (owner password, node token, API token)`);
});
const stop = () => { server.close(); db.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
