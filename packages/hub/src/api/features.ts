// Every feature of the hub, in the order they start (ADR-017): a new one is its own route file and one line here. Each is
// given its part of the hub; a hub that runs without one (no key, switched off, a test) leaves it out of `parts`, and
// its routes answer so.
import type { CardDesk } from '../cards/index.ts';
import { BrowserAccounts, Connections, without } from '../connections/index.ts';
import type { Cuts } from '../cuts/index.ts';
import type { Digest } from '../digest/index.ts';
import type { Hub, LysicaKeeper } from '../fleet/index.ts';
import { Measure } from '../measure/index.ts';
import { Observe } from '../observe/index.ts';
import type { MemoryFeed } from '../memory/index.ts';
import type { RuleDesk } from '../standing-rules/index.ts';
import type { TaskRunner, TaskTeller } from '../tasks/index.ts';
import { followTasks } from '../workstreams/index.ts';
import { accountRoutes } from './accounts.ts';
import { cardRoutes } from './cards.ts';
import { connectionRoutes } from './connections.ts';
import { datastoreRoutes, NO_DATASTORES, type DatastoresDeps } from './datastores.ts';
import { digestRoutes } from './digest.ts';
import { domainRoutes } from './domains.ts';
import { eventRoutes, NO_EVENTS, type EventDeps } from './events.ts';
import type { Feature } from './feature.ts';
import { fleetRoutes } from './fleet.ts';
import { idleRoutes, NO_IDLE, type IdleDeps } from './idle.ts';
import { lysicaRoutes, NO_LYSICA, type LysicaDeps } from './lysica.ts';
import { measureRoutes } from './measure.ts';
import { memoryRoutes } from './memory.ts';
import { observeRoutes } from './observe.ts';
import { personaRoutes } from './persona.ts';
import { NO_PLUGINS, pluginRoutes, type PluginDeps } from './plugins.ts';
import { releaseRoutes } from './release.ts';
import { resourceRoutes } from './resources.ts';
import { Router } from './router.ts';
import { ruleRoutes } from './rules.ts';
import { pictureRoutes } from './pictures.ts';
import { sessionRoutes } from './sessions.ts';
import { ShownQuestions } from './shown.ts';
import { startAgainRoute } from './start-again.ts';
import { stateRoutes } from './state.ts';
import { suggestionRoutes } from './suggestions.ts';
import { taskRoutes } from './tasks.ts';
import { NO_VAULT, vaultRoutes, type VaultDeps } from './vault.ts';
import { viewRoutes } from './views.ts';
import { webhookRoutes } from './webhooks.ts';
import { workstreamRoutes } from './workstreams.ts';

/** Memory as the routes need it: the feed (store and embedder), or null when the hub runs with FLEET_MEMORY=off; and the digest, which works without it. */
export interface MemoryDeps { feed: MemoryFeed | null; minSimilarity?: number; digest?: Digest }

export interface Parts {
  lysica?: LysicaDeps & { run?: Pick<LysicaKeeper, 'start' | 'stop'> };
  memory?: MemoryDeps;
  tasks?: TaskRunner | null;
  /** Who tells Lysica that tasks she started ended (A-25); null: nobody does. */
  teller?: TaskTeller | null;
  vault?: VaultDeps;
  datastores?: DatastoresDeps & { start?(): void; close?(): Promise<void> };
  plugins?: PluginDeps;
  events?: EventDeps;
  /** What is asked of the owner (H-9); null: this hub runs without them, and their routes say so. */
  cards?: CardDesk | null;
  /** What has a session go on whose work a restart of its computer cut (ADR-035); null: nothing does. */
  cuts?: Cuts | null;
  /** What the owner no longer wants to be asked (H-10); it works with the cards, and a hub without them has none. */
  rules?: RuleDesk | null;
  /** Who sees that no worker stands still in vain, and how the owner wants workers managed (ADR-038). */
  idle?: IdleDeps;
}

export function hubFeatures(hub: Hub, parts: Parts = {}): Feature[] {
  const { memory = { feed: null }, tasks = null, teller = null, vault = NO_VAULT, plugins = NO_PLUGINS, events = NO_EVENTS, cards = null, cuts = null, rules = null, idle = NO_IDLE } = parts;
  hub.vaultEntries = () => vault.vault?.list() ?? null; // what a session holds is judged by it (fleet/hosts.ts)
  const lysica: NonNullable<Parts['lysica']> = parts.lysica ?? NO_LYSICA;
  const datastores: NonNullable<Parts['datastores']> = parts.datastores ?? NO_DATASTORES;
  let unfollow = (): void => {};
  // What a read that counts served the supervisor of each question, for the yes of hers the session routes take (A-3): it
  // follows the hub from its start, and a hub that takes the port (a rollback too) starts it empty.
  const shown = new ShownQuestions();
  let unfollowShown = (): void => {};
  const measure = new Measure(hub, { waits: (id) => cards?.shown().some((c) => c.id === id) ?? false });
  const observe = new Observe(hub, { zone: () => plugins.host?.zone ?? 'UTC' });
  // The owner's accounts as one list over whoever keeps each (E-5): the plugins, and those in a browser.
  const domains = () => hub.domains.config.domains;
  const browserAccounts = new BrowserAccounts(hub, domains);
  const connections = new Connections([plugins.host ?? without('plugins-off'), browserAccounts], domains);
  return [
    { name: 'fleet', routes: (r) => fleetRoutes(r, hub, shown) },
    { name: 'sessions', routes: (r) => { sessionRoutes(r, hub, shown, tasks, vault); startAgainRoute(r, hub, tasks); viewRoutes(r, hub); pictureRoutes(r, hub); }, start: () => { unfollowShown = shown.follow(hub.bus, (id) => hub.sessions.get(id)); }, serve: () => shown.clear(), stop: () => unfollowShown() },
    { name: 'accounts', routes: (r) => accountRoutes(r, hub, tasks) },
    { name: 'suggestions', routes: (r) => suggestionRoutes(r, hub) },
    { name: 'releases', routes: (r) => releaseRoutes(r, hub) },
    { name: 'resources', routes: (r) => resourceRoutes(r, hub) },
    { name: 'page state', routes: (r) => stateRoutes(r, hub) },
    // From before anything acts until the last answer is out, also while another hub serves (O-4).
    { name: 'observe', routes: (r) => observeRoutes(r, observe), start: () => observe.start(), standby: () => observe.write(), stop: () => observe.stop(), close: () => observe.close(), answered: (a) => observe.answered(a) },
    // Before whatever acts as it starts (H-12).
    { name: 'measure', routes: (r) => measureRoutes(r, measure), start: () => measure.start(), serve: () => measure.serve(), standby: () => measure.standby(), stop: () => measure.stop() },
    { name: 'lysica', routes: (r) => lysicaRoutes(r, hub, lysica, events.teller), start: () => lysica.run?.start(), stop: () => lysica.run?.stop() },
    { name: 'persona', routes: (r) => personaRoutes(r, hub, lysica) },
    { name: 'memory', routes: (r) => memoryRoutes(r, hub, memory.feed, memory.minSimilarity, idle.preferences), start: () => memory.feed?.start(), serve: () => memory.feed?.serve(), stop: () => memory.feed?.stop(), close: () => memory.feed?.store.close() },
    // Lysica's digest (A-17): her computer asks for it over its link (parts.ts sets `hub.digestFor`), her tool here.
    { name: 'digest', routes: (r) => digestRoutes(r, hub, memory.digest ?? null) },
    // Before the tasks, whose ends it writes: it listens from their first pass until they stopped.
    { name: 'workstreams', routes: (r) => workstreamRoutes(r, hub, () => events.desk?.brings() ?? []), start: () => { unfollow = followTasks(hub); }, stop: () => unfollow() },
    { name: 'tasks', routes: (r) => taskRoutes(r, hub, tasks), start: () => tasks?.start(), serve: () => teller?.serve(), standby: () => teller?.standby(), stop: () => tasks?.stop() },
    { name: 'vault', routes: (r) => vaultRoutes(r, hub, vault), start: () => vault.grants?.start(), stop: () => vault.grants?.stop(), close: () => vault.vault?.close() },
    // Which domain a session is in is the hub's registry's own (fleet/hub.ts), so there is nothing to start here.
    { name: 'domains', routes: (r) => domainRoutes(r, hub, vault) },
    { name: 'datastores', routes: (r) => datastoreRoutes(r, datastores), start: () => datastores.start?.(), close: () => datastores.close?.() },
    // Only on the hub that holds the port: it ends cards and tells their askers, which two hubs must never both do.
    { name: 'decision cards', routes: (r) => cardRoutes(r, hub, cards, rules), serve: () => cards?.serve(), standby: () => cards?.standby() },
    // After the desk its questions go over. Two hubs must never both have a session go on.
    { name: 'work a restart cut', serve: () => cuts?.serve(), standby: () => cuts?.standby() },
    // As the cards: what is done under a rule is done once.
    { name: 'standing rules', routes: (r) => ruleRoutes(r, hub, rules), serve: () => rules?.serve(), standby: () => rules?.standby() },
    // Sources run, and Lysica is told of what waits, only on the hub that holds the port. Before the plugins: whatever one may offer some day finds the door open.
    { name: 'outside events', routes: (r) => { eventRoutes(r, events.desk); webhookRoutes(r, hub, events.webhooks); }, serve: () => { events.desk?.serve(); events.teller?.serve(); }, standby: () => { events.teller?.standby(); events.desk?.standby(); } },
    // As outside events, whose queue to her it shares.
    { name: 'workers that stand still', routes: (r) => idleRoutes(r, hub, idle), serve: () => idle.desk?.serve(), standby: () => idle.desk?.standby() },
    // Only on the hub that holds the port: never two readers on one account (feature.ts).
    { name: 'plugins', routes: (r) => pluginRoutes(r, hub, plugins), serve: () => plugins.host?.serve(), standby: (fatal) => { void plugins.host?.standby(fatal); }, close: () => plugins.host?.closed() },
    { name: 'connections', routes: (r) => connectionRoutes(r, hub, connections, browserAccounts) },
  ];
}

/** The API's whole route table. */
export function routerOf(features: readonly Feature[]): Router {
  const router = new Router();
  for (const f of features) { router.feature = f.name; f.routes?.(router); }
  return router;
}

/** The route table of a hub with these parts (tests ask it for one route). */
export const apiRouter = (hub: Hub, parts: Parts = {}): Router => routerOf(hubFeatures(hub, parts));
