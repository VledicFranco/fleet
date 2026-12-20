// What the hub hands a plugin, and the whole of what a plugin may reach (ADR-017 §5): one connection (an account), its
// settings, its own secrets and state, a clock, a fetch limited to the hosts its manifest names, a child process for a
// library that holds a socket and, when somebody asked, a reader that puts other people's words in shorter ones. Also the
// errors a plugin throws to tell the hub what went wrong.
import type { Health } from '@fleet/protocol';

/** One connection as the plugin's cards see it: plain data. */
export interface Connection<C = unknown, D = unknown> {
  readonly instance: string;
  /** What the owner calls it. */
  readonly title: string;
  readonly config: C;
  readonly health: Health;
  /** When `data` was last read for certain; null: never. */
  readonly at: Date | null;
  readonly data: D | null;
}

/**
 * A named collection of this connection's own, sealed on disk, kept across restarts and releases and deleted with the
 * connection (ADR-016: shapes grow by optional fields; a value that does not read is absent and stays in the file).
 */
export interface Collection<T> {
  get(key: string): T | null;
  set(key: string, value: T): void;
  delete(key: string): void;
  all(): Map<string, T>;
}

/** A process of the plugin's own. The hub ends it with the connection. */
export interface Child { send(message: unknown): void; kill(): void }

export interface PluginContext<C = unknown, D = unknown> extends Connection<C, D> {
  /** Always the latest, also while a refresh runs: read it after the last `await`, then save, or an action's change is undone. */
  readonly data: D | null;
  /** Keeps the connection's data and redraws the cards. A refresh may save as it goes. */
  save(data: D): void;
  /** Aborted when the connection stops or the call's time is up. */
  readonly signal: AbortSignal;
  now(): Date;
  /** The owner's time zone now (an IANA name): what «today» means. */
  readonly zone: string;
  /** One of the manifest's secret fields, or one saved with saveSecret; this connection's only. */
  secret(name: string): string | null;
  /** Kept in the vault, closed to agents; null forgets it. */
  saveSecret(name: string, value: string | null): void;
  /**
   * https to a host of the manifest's `hosts` only; an answer is at most 8 MiB (more: TooLarge). No redirect is followed: a 3xx comes back as
   * it is, and asking its `location` is a new fetch under the same rule, with the headers the plugin gives it.
   */
  fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<Response>;
  /** `name`: a letter, then up to 40 letters, digits, - and _. */
  state<T>(name: string, parse: (v: unknown) => T): Collection<T>;
  /** Runs a file of the plugin's `src/adapter/` in a process of its own, with none of the hub's environment; what it prints is dropped. */
  child(entry: URL, on: { message(message: unknown): void; exit(): void }): Child;
  /** For the hub's log: an event's name, and counts. */
  log(event: string, counts?: Record<string, number | boolean>): void;
}

/** A connection that stays open (`listen`): how it is doing. Its data goes through `ctx.save`. */
export interface Live {
  /** Connected and up to date. */
  ok(): void;
  /** Lost for now; what holds it is reconnecting by itself. */
  lost(why: string): void;
  /**
   * Over. The hub closes it and reads the error as a refresh's: AuthNeeded asks the owner, NeedsSetup waits for them,
   * RetryAfter and any other listen again, later.
   */
  ended(error: Error): void;
}

/** Other people's words to put in shorter ones. */
export interface ReadRequest {
  /** What to write, in the plugin's own words. Never put other people's text here. */
  instructions: string;
  notes: ReadonlyArray<{ ref: string; text: string }>;
}

/**
 * What comes back: the one shape there is, checked by the hub. Each item names the notes it is about, only ones it was
 * given; the text is plain and holds no address.
 */
export interface Reading {
  headline?: string;
  items: Array<{ refs: string[]; gist: string; ask?: 'reply' | 'decide' | 'do' | 'fyi'; /** A day. */ due?: string }>;
}

/** The context of a tool or an action: the only two that run because somebody asked. */
export interface AskedContext<C = unknown, D = unknown> extends PluginContext<C, D> {
  /**
   * A Claude session with no tools at all reads the notes (ADR-017 §10). Throws when the owner keeps this connection's words
   * here (NeedsSetup), no account can read now, or the answer does not fit: a plugin must be useful without it.
   */
  read(request: ReadRequest): Promise<Reading>;
}

// Only these errors' messages, and the `why` of `lost`, are ever shown, to the owner or to Lysica (300 characters of them): they
// are the plugin's own words, and never quote the provider, a message or an address. Of any other error the hub says that it
// could not be read, and logs its name. What Fleet itself refuses (NotAllowed, limits.ts) it says in its own words.

/** The login is no longer good. The hub stops asking and shows the owner one «Reconnect» card. */
export class AuthNeeded extends Error { override name = 'AuthNeeded'; }

/** It cannot work as it is set up (a missing permission, an administrator's refusal). */
export class NeedsSetup extends Error { override name = 'NeedsSetup'; }

/** Asked to slow down: nothing before `ms` from now. What was saved before it stays. */
export class RetryAfter extends Error {
  override name = 'RetryAfter';
  readonly ms: number;
  constructor(ms: number, message = 'asked to wait') { super(message); this.ms = ms; }
}

/** `ctx.fetch` got more than it may take in one answer: asking again gives the same, asking for less may not. */
export class TooLarge extends Error { override name = 'TooLarge'; }
