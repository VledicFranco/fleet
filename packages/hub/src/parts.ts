// What this hub is made of, opened from its configuration: Lysica's persona, keeper, studio and voice, memory and its embedder, her digest,
// the decision cards, the standing rules, who sees that no worker stands still, the tasks, the vault, the master's datastores, the plugins, the sources of outside events. One that cannot open leaves the hub up, and its routes say why.
import fs from 'node:fs';
import path from 'node:path';
import { createGemini, DEFAULT_VOICE, type Gemini } from '@fleet/gemini';
import { localEmbedder, type LocalEmbedder } from '@fleet/embed';
import { MemoryStore } from '@fleet/memory';
import { fileKeyStore, keychainKeyStore, KEYCHAIN_SERVICE, keyModeOf, openKey, Vault, VAULT_FILE } from '@fleet/vault';
import type { EventDeps, Feature, Parts, PluginDeps, VaultDeps } from './api/index.ts';
import { CardDesk } from './cards/index.ts';
import { setting, type HubEnv } from './config.ts';
import { Cuts } from './cuts/index.ts';
import { Datastores } from './datastores/index.ts';
import { Digest, waitingCards } from './digest/index.ts';
import { EventDesk, EventTeller } from './events/index.ts';
import { LysicaKeeper, type Hub } from './fleet/index.ts';
import { IdleDesk, WorkerPreferences } from './idle/index.ts';
import { MediaStore, PersonaFile } from './lysica/index.ts';
import { pageZone } from './measure/index.ts';
import { geminiEmbedder, MemoryFeed } from './memory/index.ts';
import { HerNotes } from './notes/index.ts';
import { PluginHost, PLUGINS, ReaderDesk } from './plugins/index.ts';
import { PresenceSource } from './presence/index.ts';
import { WorkstreamReminders } from './reminders/index.ts';
import { idlePorts, rulePorts } from './rule-ports.ts';
import { RuleDesk } from './standing-rules/index.ts';
import { TaskRunner, TaskTeller } from './tasks/index.ts';
import { ClockSource, openMeteo, TIME_PLACE_FILE, TimePlaceFile, WeatherSource } from './time-place/index.ts';
import { SessionGrants } from './vault/index.ts';
import { WebhookSource } from './webhook/index.ts';

const complain = (line: string) => console.error(`[fleet-hub] ${line}`);
const say = (line: string) => console.log(`[fleet-hub] ${line}`);

/** The hub's parts, and what else must close with it (the local embedder's process). */
export function openParts(hub: Hub, c: HubEnv, apiToken: string): { parts: Required<Omit<Parts, 'lysica'>> & Pick<Parts, 'lysica'>; more: Feature[] } {
  const { env, dataDir } = c;
  // Lysica's studio and voice (ADR-005): Gemini when the owner gave the hub a key, her pictures under the data dir.
  const gemini = env.GEMINI_API_KEY ? createGemini({ apiKey: env.GEMINI_API_KEY, baseUrl: env.FLEET_GEMINI_BASE_URL || undefined }) : null;
  // Who she is, as the owner set it (V-10): read again whenever it is needed.
  const persona = new PersonaFile(path.resolve(env.FLEET_LYSICA_PERSONA || path.join(dataDir, 'persona.json')), hub);
  // Lysica, the fleet's one supervisor, is kept awake by the hub (ADR-008); FLEET_LYSICA_KEEP=off is for test fleets.
  const keeper = new LysicaKeeper(hub, { apiToken, enabled: env.FLEET_LYSICA_KEEP !== 'off', model: env.FLEET_LYSICA_MODEL || undefined, persona: () => persona.read().persona });
  const lysica = { gemini, media: new MediaStore(path.join(dataDir, 'lysica', 'media'), hub.db), voice: env.FLEET_LYSICA_VOICE || DEFAULT_VOICE, keeper, persona, run: keeper };
  const { feed, local } = openMemory(hub, c, gemini);
  const vault = openVault(hub, c);
  const plugins = openPlugins(hub, c, vault);
  // What is asked of the owner (H-9): kept in the hub's file, told to every page, and its answer to whoever asked.
  const cards = new CardDesk(hub);
  // What has a session go on whose work a restart of its computer cut, or asks the owner (ADR-035).
  const cuts = new Cuts(hub, cards);
  // Tasks (RFC 002 A-4): briefs handed to workers, outcomes decided by their done-checks.
  const tasks = new TaskRunner(hub, hub.db.tasks, { held: (id) => cuts.holds(id) });
  // What they said yes to for the next ones too (H-10): it reads the cards, and the cards know nothing of it.
  const rules = new RuleDesk(hub, rulePorts(hub, cards, cuts, tasks.workers, (id) => desk.staysPut(id)));
  // Who tells Lysica of something between her turns, by one queue: of outside events, of workers that stand still (ADR-038), and of her tasks that ended (ADR-041).
  const notes = new HerNotes(hub);
  const desk = new IdleDesk(hub, idlePorts(hub, cards, cuts, tasks.workers), notes);
  const idle = { desk, preferences: feed && new WorkerPreferences(hub, feed.store, desk.runs) };
  // What Lysica needs to go on when Claude Code starts her conversation (A-17): her computer asks for it, or her tool does.
  // What the owner's tray shows is in it: the decision cards, and of the plugins the board's lines that ask the owner.
  const digest = new Digest(hub, feed?.store ?? null, { cards: { unanswered: () => waitingCards(cards.open()) }, plugins: () => plugins.host?.state() ?? [] });
  hub.digestFor = (nodeId, ask) => digest.forStart(nodeId, ask);
  // Where the owner is, for whatever goes by their day: the zone of their own file, else the one their page last said (H-12), else null.
  const timePlace = new TimePlaceFile(path.join(dataDir, TIME_PLACE_FILE));
  const ownerZone = (): string | null => timePlace.read().plans?.timeZone ?? pageZone(hub.db);
  return {
    parts: {
      lysica,
      memory: { feed, minSimilarity: setting(env, 'FLEET_MEMORY_MIN_SIMILARITY', { min: 0, max: 1 }), digest },
      tasks,
      teller: new TaskTeller(hub, notes),
      vault,
      // The master's MongoDB and Postgres with pgvector (ADR-012), when configured: opened in the background, their health
      // at GET /api/datastores. One that is down never stops the hub; their URLs are never logged.
      datastores: new Datastores({ mongoUrl: env.FLEET_MONGO_URL, pgUrl: env.FLEET_PG_URL }),
      plugins,
      events: openEvents(hub, vault, cards, notes, { timePlace, zone: () => ownerZone() ?? 'UTC' }),
      cards,
      cuts,
      rules,
      idle,
    },
    more: [{
      name: 'embedder',
      start: () => {
        if (feed) say(`memory on (${feed.embedder ? `words and meaning: ${feed.embedder.model}` : 'words only'})`);
        if (!gemini) say(`no GEMINI_API_KEY: ${hub.commander()} works, without her studio and voice`);
      },
      stop: () => local?.close(),
    }],
  };
}

/**
 * Memory (RFC 002 §3): episodes and facts in <data>/memory.db, searchable by words and by meaning. Meaning comes from a
 * local model by default (FLEET_MEMORY_EMBED=local: EmbeddingGemma in a child process, downloaded once into
 * <data>/models; nothing leaves the computer), from Gemini only when the owner chooses it (=gemini sends session text
 * to Google), or not at all (=off).
 */
function openMemory(hub: Hub, { env, dataDir }: HubEnv, gemini: Gemini | null): { feed: MemoryFeed | null; local: LocalEmbedder | null } {
  const mode = env.FLEET_MEMORY_EMBED || 'local';
  if (!['local', 'gemini', 'off'].includes(mode)) complain(`FLEET_MEMORY_EMBED=${mode} is not local, gemini or off: memory searches by words only`);
  if (mode === 'gemini' && !gemini) complain('FLEET_MEMORY_EMBED=gemini needs GEMINI_API_KEY: memory searches by words only');
  const dims = setting(env, 'FLEET_MEMORY_DIMS', { min: 1, max: 3072, whole: true }) ?? 256;
  if (env.FLEET_MEMORY === 'off') return { feed: null, local: null };
  let local: LocalEmbedder | null = null;
  if (mode === 'local') {
    try { local = localEmbedder({ cacheDir: path.join(dataDir, 'models'), dims, log: say }); } catch (e) { complain(`${e instanceof Error ? e.message : e}: memory searches by words only`); }
  }
  const embedder = local ?? (mode === 'gemini' && gemini ? geminiEmbedder(gemini, dims) : null);
  const feed = new MemoryFeed(hub, new MemoryStore(path.join(dataDir, 'memory.db')), embedder, { retentionDays: setting(env, 'FLEET_MEMORY_DAYS', { min: 1, max: 36_500 }) ?? 180, tickMs: 10_000 });
  return { feed, local };
}

/**
 * The vault (ADR-010): the owner's non-Claude secrets in <data>/vault.db under a master key in the OS keychain (account:
 * this data dir) or <data>/vault.key. A vault that cannot open leaves the hub up and its routes answering 503 with why.
 */
function openVault(hub: Hub, { env, dataDir }: HubEnv): VaultDeps {
  const grants = new SessionGrants(hub, hub.db.grants);
  const { mode, warning } = keyModeOf(env.FLEET_VAULT_KEY);
  if (warning) complain(warning);
  try {
    const file = path.join(dataDir, 'vault.key');
    const k = openKey({ mode, keychain: keychainKeyStore(KEYCHAIN_SERVICE, dataDir), file: fileKeyStore(file), vaultExists: fs.existsSync(path.join(dataDir, VAULT_FILE)) });
    const vault = new Vault(dataDir, k.key);
    say(`vault key: ${k.source} (${k.reason})`);
    // Node's file modes mean nothing on Windows: there the key file is only as private as the data folder's permissions.
    if (k.source === 'file' && process.platform === 'win32') complain(`vault: on Windows ${file} is protected only by its folder's permissions; keep that folder the owner's alone`);
    return { vault, key: k.source, grants };
  } catch (e) {
    const problem = e instanceof Error ? e.message : String(e);
    complain(`the vault is not open: ${problem}`);
    return { vault: null, key: null, grants, problem };
  }
}

/**
 * What happens outside Fleet (ADR-020): the list of what brings it. A new source is its own folder and one element here. An
 * event carded to a decision card names one the card desk keeps, and that waits for the owner. The clock and the weather
 * bring nothing, and the weather asks nothing, until the owner writes their file, `timePlace` (E-3); what a computer is used for,
 * until they write one on that computer (E-11). `zone`: whose day it is as a workstream comes back (V-13), after as many
 * quiet days as its domain has in the owner's file (V-17); with `cards` it also ends the card that said the day of a to-do (A-13).
 */
function openEvents(hub: Hub, { vault }: VaultDeps, cards: CardDesk, notes: HerNotes, on: { timePlace: TimePlaceFile; zone: () => string }): EventDeps {
  const webhooks = new WebhookSource(vault);
  const quietDaysOf = (domain: string) => hub.domains.config.domains.find((d) => d.id === domain)?.quietDays;
  const back = new WorkstreamReminders(hub, on.zone, cards, undefined, quietDaysOf);
  const sources = [webhooks, new ClockSource(on.timePlace, hub.db), new WeatherSource(on.timePlace, hub.db, openMeteo()), new PresenceSource(hub), back];
  return { desk: new EventDesk(hub, sources, { cardState: (id) => cards.stateOf(id) }), webhooks, teller: new EventTeller(hub, { notes }) };
}

/** The plugins (ADR-017): their secrets and the keys that seal what they keep are in the vault, so without it none connects. */
function openPlugins(hub: Hub, { env, release }: HubEnv, { vault }: VaultDeps): PluginDeps {
  if (env.FLEET_PLUGINS === 'off') return { host: null, problem: 'plugins are switched off (FLEET_PLUGINS=off)' };
  const log = (line: string) => say(`plugins: ${line}`);
  // One stand-in for every provider, for tests. It is sent whatever a plugin would send, keys included: this computer's only.
  let upstream = env.FLEET_PLUGIN_UPSTREAM || undefined;
  if (upstream && !['127.0.0.1', 'localhost'].includes(URL.parse(upstream)?.hostname ?? '')) { complain('FLEET_PLUGIN_UPSTREAM is not an address of this computer: plugins are off'); return { host: null, problem: 'FLEET_PLUGIN_UPSTREAM is not an address of this computer' }; }
  if (upstream) complain(`plugins talk to the stand-in at ${upstream}, never to a real provider (FLEET_PLUGIN_UPSTREAM)`);
  const desk = new ReaderDesk({
    candidates: () => [...hub.nodes.values()].filter((n) => n.online).map((n) => ({ nodeId: n.id, accountId: hub.pickAccount(n.id)?.id ?? null, windows: n.os.startsWith('win32') })),
    ask: (nodeId, q, ms) => hub.rpc(nodeId, 'account.read', q, ms),
    audit: (actor, { accountId, nodeId, ...data }) => hub.audit(actor, 'plugin.read', { accountId: String(accountId), nodeId: String(nodeId) }, data),
  }, hub.db, { model: env.FLEET_READER_MODEL || 'haiku', log });
  const host: PluginHost = new PluginHost({
    plugins: PLUGINS, db: hub.db, vault, release, upstream, log, read: (request, who) => desk.read(request, who),
    tell: hub.browserChannel(() => ({ t: 'plugins', plugins: host.state() })),
    health: (plugin, connection, health) => hub.event({ kind: 'plugin.health', actor: 'system', sessionId: null, nodeId: null, accountId: null, data: { plugin, connection, health } }),
  });
  return { host };
}
