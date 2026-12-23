// A plugin's shape (ADR-017): its manifest (data), how it reads (refresh on a timer, or listen on an open connection), the
// cards it draws from what all its connections read, the tools it gives Lysica and the buttons it gives the owner. The hub
// calls all of it; a plugin never starts a timer, registers a route or sends to a person.
import type { CardDraft, ConfigField, ConnectionKind, ToolEffect } from '@fleet/protocol';
import type { z } from 'zod/v4';
import type { AskedContext, Connection, Live, PluginContext } from './context.ts';

/** Anything with a `parse` that returns the value or throws: a zod schema fits. */
export interface Parser<T> { parse(v: unknown): T }

export interface Manifest {
  api: 1;
  /** Also the first part of its tools' names: `calendar` gives `calendar_agenda`. */
  id: string;
  title: string;
  /** One line: what the owner gets. */
  summary: string;
  icon: string;
  /** What kind of account it connects, in the list of all the owner's accounts (E-5); left out, `other`. */
  kind?: ConnectionKind;
  /** `life` (default), or Lysica's `board`. */
  place?: 'life' | 'board';
  /** true: one connection per account. false: exactly one, always there, nothing to connect. */
  multiple: boolean;
  /** Every host `ctx.fetch` may reach: `slack.com`, or `*.example.com` for its subdomains. */
  hosts: readonly string[];
  /** Every host a card may link to, in the same form. `*`: any, when nobody can list them (a meeting's video host). */
  links: readonly string[];
  fields: readonly ConfigField[];
}

/**
 * `facts`: what code computed: numbers, states, times and ids, by connection id where they differ. Every string and key in it
 * is one token (`notFacts`), so no sentence fits; an id another person can choose goes through `ref`. `words`: by connection
 * id, anything another person could have written, and anything a model wrote after reading it. The hub hands on those of the
 * connections open to Lysica, and adds each connection's title, health and last read itself.
 */
export interface ToolResult { facts: unknown; words?: Record<string, unknown> }

/**
 * For a tool's facts about one connection: whether what it tells is all there is now. Of one that cannot be read (its login
 * ended, its service is down) what was read last is still told, and what came since is not known. `whole`: that read had all.
 */
export const wholeOf = (c: Pick<Connection, 'health'>, whole: boolean): { whole: boolean; why?: string } =>
  (c.health === 'ok' ? { whole } : { whole: false, why: c.health });

/** What `wholeOf` says, for the description of a tool that uses it. */
export const WHOLE = '`whole: false`: part of it is not known, so never say that nothing or nobody waits. With a `why` the account cannot be read '
  + 'now, what is told is from its last read, and what came since is not known: `auth`, its login ended and only the owner can log in again; `stale` or '
  + '`error`, it could not be read again yet and Fleet keeps trying; `starting`, it is being read for the first time.';

export interface ToolDef<C, D> {
  /** For Lysica: what it gives and when to use it. */
  description: string;
  input: z.ZodObject;
  effect: ToolEffect;
  /** Its result can carry `words`. */
  words: boolean;
  /**
   * `all`: every connection that is on and set up, the ones that cannot read now included (their `health` says so).
   * `missing`: the titles of those that are on and not set up: nothing is known of them, so nothing is whole.
   */
  run(all: ReadonlyArray<AskedContext<C, D>>, input: Record<string, unknown>, at?: { missing: readonly string[] }): Promise<ToolResult> | ToolResult;
}

export interface ActionResult<C = unknown, D = unknown> {
  /** Said to the owner in one line: the plugin's own words. */
  message?: string;
  /** Takes it back: the owner is offered «Undo» for a minute. Give one wherever it can be done; it gets a context of its own. */
  undo?(ctx: AskedContext<C, D>): Promise<void> | void;
}
export interface ActionDef<C, D> {
  /** On the item's connection, or the card's. `at`: the card's own when the owner pressed; what came after it, they have not seen. */
  run(ctx: AskedContext<C, D>, target: { card: string; item: string | null; at: Date | null }): Promise<ActionResult<C, D> | void> | ActionResult<C, D> | void;
}

/** A login on the provider's own page. The hub makes `state` and the PKCE pair, and calls `exchange` once. */
export interface OAuthDef<C, D> {
  /** The address to send the owner to; null: as it is set up, this connection has no such login. */
  start(ctx: PluginContext<C, D>, o: { redirectUri: string; state: string; challenge: string }): string | null;
  /** Swaps the code for tokens and keeps them with `ctx.saveSecret`. */
  exchange(ctx: PluginContext<C, D>, o: { code: string; redirectUri: string; verifier: string }): Promise<void>;
}

export interface HubPlugin<C, D> {
  manifest: Manifest;
  /** The form's values, secrets left out. Refused: the connection waits in `setup` with the reason. */
  config: Parser<C>;
  /**
   * What was last read: a cache the hub may drop, and drops when a release cannot parse it. What the provider cannot give
   * again (the owner's choices, a message sent once) goes in `ctx.state`, one key each.
   */
  data: Parser<D>;
  /** How often to refresh, at least a minute. */
  everyMs: number;
  /** Reads, and saves what it read. The connection is up to date when this resolves. */
  refresh?(ctx: PluginContext<C, D>): Promise<void>;
  /** Opens a connection that stays; resolves with how to close it. */
  listen?(ctx: PluginContext<C, D>, live: Live): Promise<() => Promise<void> | void>;
  /**
   * Pure: the same connections and time give the same cards. `all` and `missing` as for a tool; the hub itself names the
   * missing on a card over every connection. Called on new data and every minute.
   */
  cards(all: ReadonlyArray<Connection<C, D>>, at: { now: Date; zone: string; missing?: readonly string[] }): CardDraft[];
  tools?: Record<string, ToolDef<C, D>>;
  actions?: Record<string, ActionDef<C, D>>;
  oauth?: OAuthDef<C, D>;
  /** The owner removed the connection: give back what the provider holds (revoke a token). Best effort. */
  removed?(ctx: PluginContext<C, D>): Promise<void>;
}

/** A plugin of any settings and data, as the registry holds it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyPlugin = HubPlugin<any, any>;

/** Their tools are Fleet's own, and the provenance gate trusts some of them by name. */
const TAKEN = new Set(['fleet', 'memory', 'gemini', 'vault']);

export function definePlugin<C, D>(p: HubPlugin<C, D>): HubPlugin<C, D> {
  if (TAKEN.has(p.manifest.id)) throw new Error(`plugin id ${p.manifest.id}: the name of Fleet's own tools`);
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(p.manifest.id)) throw new Error(`plugin id ${p.manifest.id}: lowercase letters, digits and -`);
  for (const t of Object.keys(p.tools ?? {})) if (!/^[a-z][a-z0-9_]{0,31}$/.test(t)) throw new Error(`${p.manifest.id}: tool ${t}: lowercase letters, digits and _`);
  if (!p.refresh && !p.listen) throw new Error(`${p.manifest.id}: reads nothing (no refresh, no listen)`);
  if (p.refresh && p.everyMs < 60_000) throw new Error(`${p.manifest.id}: refreshes more often than once a minute`);
  if (p.manifest.hosts.includes('*')) throw new Error(`${p.manifest.id}: fetches from any host`);
  return p;
}

/** Whether `host` is one of `allowed` (`a.com` exactly, or `*.a.com` for any subdomain of it). An empty list allows none. */
export function hostAllowed(host: string, allowed: readonly string[]): boolean {
  const h = host.toLowerCase();
  return allowed.some((a) => (a.startsWith('*.') ? h.endsWith(a.slice(1).toLowerCase()) && h.length > a.length - 1 : h === a.toLowerCase()));
}

/** Whether a card may carry this address: https, to one of the manifest's `links`. */
export function linkAllowed(href: string, links: readonly string[]): boolean {
  const u = URL.parse(href);
  return u?.protocol === 'https:' && !u.username && !u.password && (links.includes('*') || hostAllowed(u.hostname, links));
}
