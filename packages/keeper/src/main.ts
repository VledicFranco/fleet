// fleet-keeper's entry (ADR-006): `fleet-keeper hub` or `fleet-keeper node`, configured from the environment (docs/spec.md
// «Releases»). It runs until SIGINT, SIGTERM or SIGHUP, then stops what it runs; a second signal kills it at once.
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Releases, StateFile } from './releases/index.ts';
import { keeperNumbers, unsupportedPlatform } from './rules.ts';
import { HubKeeper, NodeKeeper } from './run/index.ts';

const role = process.argv[2];
if (role !== 'hub' && role !== 'node') {
  console.error('usage: fleet-keeper hub | fleet-keeper node');
  process.exit(2);
}
const unsupported = unsupportedPlatform(process.platform);
if (unsupported) {
  console.error(`[fleet-keeper] ${unsupported}`);
  process.exit(2);
}
const env = process.env;
const log = (line: string) => console.error(`[fleet-keeper] ${role}: ${line}`);
/** The checkout this keeper runs from (git's top level above this package): what runs before the first release. */
let source: string;
try {
  source = execFileSync('git', ['-C', fileURLToPath(new URL('..', import.meta.url)), 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
} catch {
  console.error('[fleet-keeper] fleet-keeper runs from a git checkout of Fleet (git clone, then npm install)');
  process.exit(2);
}
const dataDir = path.resolve(env.FLEET_KEEPER_DATA ?? path.join(os.homedir(), '.fleet', 'keeper'));
const releases = new Releases({ repo: path.resolve(env.FLEET_KEEPER_REPO ?? source), dir: path.join(dataDir, 'releases'), source, log });
const { port, watchMs } = keeperNumbers(env, log);

let keeper: HubKeeper | NodeKeeper;
if (role === 'hub') {
  keeper = new HubKeeper({
    host: env.FLEET_HUB_HOST || '127.0.0.1', // empty is unset: Node takes an empty host for every interface (O-15)
    port,
    watchMs,
    releaseBranch: env.FLEET_RELEASE_BRANCH || 'origin/main',
    env,
    log,
  }, releases, new StateFile(dataDir, 'hub'));
} else {
  const name = env.FLEET_NODE_NAME ?? os.hostname().split('.')[0];
  keeper = new NodeKeeper({ watchMs, env, log, fatal: (code) => void stop('the node cannot run', code) }, releases, new StateFile(dataDir, `node-${name}`));
}

let stopping = false;
async function stop(why: string, code: number): Promise<void> {
  if (stopping) {
    log(`${why} again: killing what runs now`);
    await keeper.kill();
    process.exit(code || 1);
  }
  stopping = true;
  log(`${why}: stopping`);
  await keeper.stop();
  process.exit(code);
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => void stop(sig, 0));
process.on('uncaughtException', (e) => {
  console.error('[fleet-keeper] fatal error:', e);
  void stop('fatal error', 1);
});
process.on('unhandledRejection', (e) => { console.error('[fleet-keeper] unhandled rejection:', e); });

try {
  // From here on a remote branch's tip is read at the URL its remote has now (Releases.pinRemotes).
  await releases.pinRemotes();
  await keeper.start();
  log(`up · data=${dataDir} · repo=${env.FLEET_KEEPER_REPO ? path.resolve(env.FLEET_KEEPER_REPO) : source}`);
} catch (e) {
  log(`cannot start: ${e instanceof Error ? e.message : e}`);
  await keeper.stop();
  process.exit(1);
}
