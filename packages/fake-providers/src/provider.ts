// What one stand-in is (ADR-017): a service a plugin reads, answering for its hosts from a made-up week that is always
// this one, so a card looks alive whenever it is opened. Nothing in it is, or looks like, a real person's data.
export interface Asked { url: URL; method: string; headers: Record<string, string>; body: string }
export interface Answer { status?: number; headers?: Record<string, string>; /** An object is sent as JSON. */ body?: unknown }

/** How a service fails on purpose: its login is over, it asks to slow down, it is down. */
export type Mode = 'ok' | 'auth' | 'slow' | 'down';

export interface World {
  now(): Date;
  /** An instant `days` from today (UTC) at `hh:mm`, for events and messages. */
  at(days: number, time: string): Date;
  /** `minutes` ago. */
  ago(minutes: number): Date;
  /** Whether new things go on coming in by themselves. */
  news: boolean;
}

/** A connection a test environment begins with: what the owner would type, and the code its login page would send them back with. */
export interface Seed { plugin: string; title: string; values: Record<string, unknown>; code?: string }

export interface Provider {
  name: string;
  seeds?: readonly Seed[];
  hosts: readonly string[];
  answer(asked: Asked): Answer | Promise<Answer>;
  /** How it says each failure, when not with a 401, a 429 and a 500. */
  fails?(mode: Exclude<Mode, 'ok'>, asked: Asked): Answer | null;
}

/** A library in a process of the plugin's own (its src/adapter/), seen from the plugin: what it says and is told. */
export interface ChildProvider {
  name: string;
  seeds?: readonly Seed[];
  /** The end of its entry's path: `plugin-x/src/adapter/file.ts`. */
  entry: string;
  open(say: (message: unknown) => void, mode: () => Mode): { said(message: unknown): void; close(): void };
}

export function world(now: () => Date = () => new Date(), { news = true }: { news?: boolean } = {}): World {
  return {
    now, news,
    at: (days, time) => { const [h, m] = time.split(':').map(Number); const n = now(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + days, h, m)); },
    ago: (minutes) => new Date(now().getTime() - minutes * 60_000),
  };
}
