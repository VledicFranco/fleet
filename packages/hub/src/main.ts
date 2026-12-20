// fleet-hub's entry: configuration from the environment (docs/spec.md «Configuration»), the store, auth, the Hub
// and its server wired together, and a clean shutdown on SIGINT, SIGTERM, SIGHUP or a fatal error. Run by fleet-keeper
// (ADR-006), it serves the connections the keeper hands it instead of listening on the public port.
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { webBuildId, webDistDir } from '@fleet/web';
import { createGemini, DEFAULT_VOICE } from '@fleet/gemini';
import { allowedHosts, loadSecrets, Auth } from './auth/index.ts';
import { Db } from './store/index.ts';
import { Hub, LysicaKeeper } from './fleet/index.ts';
import { closeServer, createServer, type VaultDeps } from './api/index.ts';
import { Digest } from './digest/index.ts';
import { attachKeeper } from './keeper/index.ts';
import { MediaStore, PersonaFile } from './lysica/index.ts';
import { gateModeOf, limitFrom } from './rules/index.ts';
import { MemoryStore } from '@fleet/memory';
import { MemoryFeed, geminiEmbedder } from './memory/index.ts';
import { localEmbedder } from '@fleet/embed';
import { TaskRunner } from './tasks/index.ts';
import { followTasks } from './workstreams/index.ts';
import { fileKeyStore, keychainKeyStore, KEYCHAIN_SERVICE, keyModeOf, openKey, Vault, VAULT_FILE } from '@fleet/vault';
import { SessionGrants } from './vault/index.ts';
import { Datastores } from './datastores/index.ts';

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
const publicUrl = env.FLEET_HUB_PUBLIC_URL || `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`;
const hub = new Hub(db, {
  publicUrl,
  allowedPermissionModes: (env.FLEET_ALLOWED_PERMISSION_MODES ?? 'default,acceptEdits,plan,auto,dontAsk').split(',').map((s) => s.trim()),
  // Unset: no cap per account (each node still has FLEET_MAX_SESSIONS). A bad value warns and leaves it uncapped.
  maxSessionsPerAccount: numberEnv('FLEET_MAX_SESSIONS_PER_ACCOUNT', 1, 1000, true),
  // The supervisor's budget (V-4); 0 forbids it. Unset: that limit caps nothing; a bad value warns and forbids (a typo
  // never lifts a limit the owner meant to set).
  supervisor: {
    workers: limitEnv('FLEET_SUPERVISOR_MAX_WORKERS', 1000),
    startsPerHour: limitEnv('FLEET_SUPERVISOR_STARTS_PER_HOUR', 10_000),
    studioPerDay: limitEnv('FLEET_SUPERVISOR_STUDIO_PER_DAY', 100_000),
  },
  rotateResumePrompt: env.FLEET_ROTATE_RESUME_PROMPT ?? 'continue',
  humanActiveMs: Number(env.FLEET_HUMAN_ACTIVE_MS ?? 10_000),
  heartbeatMs: Math.max(100, Number(env.FLEET_HEARTBEAT_MS ?? 15_000)),
  supervisorGate: gateModeOf(env.FLEET_SUPERVISOR_GATE),
  release,
  releaseBranch: env.FLEET_RELEASE_BRANCH || 'origin/main',
  webBuild: () => webBuildId(webDistDir),
});
// Lysica's studio and voice (ADR-005): Gemini when the owner gave the hub a key, her pictures under the data dir.
const gemini = env.GEMINI_API_KEY ? createGemini({ apiKey: env.GEMINI_API_KEY, baseUrl: env.FLEET_GEMINI_BASE_URL || undefined }) : null;
// Lysica, the fleet's one supervisor, is kept awake by the hub (ADR-008); FLEET_LYSICA_KEEP=off is for test fleets.
const browserHosts = allowedHosts(env, publicUrl);
for (const e of browserHosts.unreadable) console.warn(`[fleet-hub] FLEET_HUB_ALLOWED_HOSTS: "${e}" names no host; ignored`);
const auth = new Auth(secrets, browserHosts.hosts);
const persona = new PersonaFile(path.resolve(env.FLEET_LYSICA_PERSONA || path.join(dataDir, 'persona.json')), hub);
const keeper = new LysicaKeeper(hub, { apiToken: auth.apiTokenForSupervisor(), enabled: env.FLEET_LYSICA_KEEP !== 'off', model: env.FLEET_LYSICA_MODEL || undefined, persona: () => persona.read().persona });
const lysica = { gemini, media: new MediaStore(path.join(dataDir, 'lysica', 'media'), db), voice: env.FLEET_LYSICA_VOICE || DEFAULT_VOICE, keeper, persona };
/** A numeric variable within [min, max] (a whole number when `whole`), else undefined with a warning: a typo never turns memory silently off. */
function numberEnv(name: string, min: number, max: number, whole = false): number | undefined {
  const raw = env[name];
  if (raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  if (Number.isFinite(n) && n >= min && n <= max && (!whole || Number.isInteger(n))) return n;
  console.error(`[fleet-hub] ${name}=${raw} is not ${whole ? 'a whole number' : 'a number'} from ${min} to ${max}: using the default`);
  return undefined;
}
/** A limit on the supervisor (rules/budget.ts limitFrom): unset is none; a bad value warns and is 0. */
function limitEnv(name: string, max: number): number | undefined {
  const { limit, warning } = limitFrom(name, env[name], max);
  if (warning) console.error(`[fleet-hub] ${warning}`);
  return limit;
}
// Memory (RFC 002 §3): episodes and facts in <data>/memory.db, searchable by words and by meaning. Meaning comes from a
// local model by default (FLEET_MEMORY_EMBED=local: EmbeddingGemma in a child process, downloaded once into
// <data>/models; nothing leaves the computer), from Gemini only when the owner chooses it (=gemini sends session text
// to Google), or not at all (=off).
const memoryOn = env.FLEET_MEMORY !== 'off';
const embedMode = env.FLEET_MEMORY_EMBED || 'local';
if (!['local', 'gemini', 'off'].includes(embedMode)) console.error(`[fleet-hub] FLEET_MEMORY_EMBED=${embedMode} is not local, gemini or off: memory searches by words only`);
if (embedMode === 'gemini' && !gemini) console.error('[fleet-hub] FLEET_MEMORY_EMBED=gemini needs GEMINI_API_KEY: memory searches by words only');
const embedDims = numberEnv('FLEET_MEMORY_DIMS', 1, 3072, true) ?? 256;
const local = memoryOn && embedMode === 'local' ? localEmbedderOrNull() : null;
const embedder = local ?? (memoryOn && embedMode === 'gemini' && gemini ? geminiEmbedder(gemini, embedDims) : null);
function localEmbedderOrNull() {
  try {
    return localEmbedder({ cacheDir: path.join(dataDir, 'models'), dims: embedDims, log: (l) => console.log(`[fleet-hub] ${l}`) });
  } catch (e) {
    console.error(`[fleet-hub] ${e instanceof Error ? e.message : e}: memory searches by words only`);
    return null;
  }
}
const memory = memoryOn
  ? new MemoryFeed(hub, new MemoryStore(path.join(dataDir, 'memory.db')), embedder, {
    retentionDays: numberEnv('FLEET_MEMORY_DAYS', 1, 36_500) ?? 180,
    tickMs: 10_000,
  })
  : null;
const minSimilarity = numberEnv('FLEET_MEMORY_MIN_SIMILARITY', 0, 1);
// What Lysica needs to go on when Claude Code starts her conversation (A-17): her computer asks for it, or her tool does.
const digest = new Digest(hub, memory?.store ?? null);
hub.digestFor = (nodeId, ask) => digest.forStart(nodeId, ask);
// Tasks (RFC 002 A-4): briefs handed to workers, outcomes decided by their done-checks.
const tasks = new TaskRunner(hub, db.tasks);
followTasks(hub); // a linked task's end goes on its workstream's timeline (A-21)
// The vault (ADR-010): the owner's non-Claude secrets in <data>/vault.db under a master key in the OS keychain (account:
// this data dir) or <data>/vault.key. A vault that cannot open leaves the hub up and its routes answering 503 with why.
const vault = openVault();
function openVault(): VaultDeps {
  const grants = new SessionGrants(hub, db.grants);
  const { mode, warning } = keyModeOf(env.FLEET_VAULT_KEY);
  if (warning) console.error(`[fleet-hub] ${warning}`);
  try {
    const k = openKey({ mode, keychain: keychainKeyStore(KEYCHAIN_SERVICE, dataDir), file: fileKeyStore(path.join(dataDir, 'vault.key')), vaultExists: fs.existsSync(path.join(dataDir, VAULT_FILE)) });
    const v = new Vault(dataDir, k.key);
    console.log(`[fleet-hub] vault key: ${k.source} (${k.reason})`);
    // Node's file modes mean nothing on Windows: there the key file is only as private as the data folder's permissions.
    if (k.source === 'file' && process.platform === 'win32') console.error(`[fleet-hub] vault: on Windows ${path.join(dataDir, 'vault.key')} is protected only by its folder's permissions; keep that folder the owner's alone`);
    return { vault: v, key: k.source, grants };
  } catch (e) {
    const problem = e instanceof Error ? e.message : String(e);
    console.error(`[fleet-hub] the vault is not open: ${problem}`);
    return { vault: null, key: null, grants, problem };
  }
}
// The master's MongoDB and Postgres with pgvector (ADR-012), when configured: opened in the background, their health at
// GET /api/datastores. One that is down never stops the hub; their URLs are never logged.
const datastores = new Datastores({ mongoUrl: env.FLEET_MONGO_URL, pgUrl: env.FLEET_PG_URL });
const server = createServer(hub, auth, webDistDir, lysica, { feed: memory, minSimilarity, digest }, tasks, vault, datastores);

/** A response still being sent when the hub stops gets this long to finish (a second signal stops it at once). */
const DRAIN_MS = 5000;
let stopping = false;
const stop = (why: string, code: number) => {
  if (stopping) process.exit(code || 1);
  stopping = true;
  if (why) console.log(`[fleet-hub] ${why}: shutting down`);
  // Nodes keep their sessions running and redial; browsers reconnect. Only the hub's own resources need closing.
  keeper.stop();
  memory?.stop();
  tasks.stop();
  vault.grants?.stop();
  local?.close();
  try { hub.closeAll(); } catch { /* best effort */ }
  void closeServer(server, DRAIN_MS).finally(() => {
    try { db.close(); } catch { /* already closed */ }
    try { memory?.store.close(); } catch { /* already closed */ }
    try { vault.vault?.close(); } catch { /* already closed */ }
    // The stores' connections are closed politely, for at most a second: a store that hangs does not hold the exit.
    void Promise.race([datastores.close(), new Promise((r) => setTimeout(r, 1000).unref())]).finally(() => process.exit(code));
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
  keeper.start();
  memory?.start();
  tasks.start();
  vault.grants?.start();
  datastores.start();
  if (memory) console.log(`[fleet-hub] memory on (${memory.embedder ? `words and meaning: ${memory.embedder.model}` : 'words only'})`);
  if (!gemini) console.log('[fleet-hub] no GEMINI_API_KEY: Lysica works, without her studio and voice');
};
if (underKeeper) {
  // The keeper owns the public port and hands connections over; this private loopback port is where it probes the hub.
  const fleetKeeper = attachKeeper(hub, server, process);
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
  });
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => stop(sig, 0));
process.on('uncaughtException', (e) => {
  console.error('[fleet-hub] fatal error:', e);
  stop('fatal error', 1);
});
process.on('unhandledRejection', (e) => { console.error('[fleet-hub] unhandled rejection:', e); });
