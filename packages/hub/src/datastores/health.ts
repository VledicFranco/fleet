// The master's datastores as the hub holds them (ADR-012): MongoDB and Postgres with pgvector, each opened lazily from
// FLEET_MONGO_URL / FLEET_PG_URL on first need and opened again after a failure, and asked for their health with a short
// timeout. A store that is down, slow or misconfigured never stops the hub: its health says so. Every error text goes
// through both connection strings' redactors before it is logged or answered; a URL is never logged.

import { openMongo, openVectorStore, redactor } from '@fleet/datastores';

export interface StoreHealth { configured: boolean; ok: boolean; version?: string; error?: string }
export interface PostgresHealth extends StoreHealth { vector?: string }
/** `GET /api/datastores`'s answer (docs/spec.md «Datastores»). */
export interface DatastoresHealth { mongo: StoreHealth; postgres: PostgresHealth }

interface Pingable<P> { ping(): Promise<P>; close(): Promise<void> }
/** How the hub opens each store: the package's openers, or stand-ins in a test. */
export interface StoreOpeners {
  openMongo(url: string, o: { timeoutMs: number }): Promise<Pingable<{ version: string }>>;
  openVectorStore(url: string, o: { connectTimeoutMs: number }): Promise<Pingable<{ version: string; vector?: string }>>;
}
export const REAL_OPENERS: StoreOpeners = { openMongo, openVectorStore };

export interface DatastoresConfig {
  mongoUrl?: string;
  pgUrl?: string;
  /** How long opening, and then a ping, may take before the store is reported down (default 3000 ms). */
  timeoutMs?: number;
  log?: (line: string) => void;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** One store: opened on first need, the opening shared by callers, forgotten on failure so the next call tries again. */
class LazyStore<P extends { version: string; vector?: string }> {
  private opening: Promise<Pingable<P>> | null = null;
  private wasOk: boolean | null = null;
  private closed = false;
  constructor(
    readonly label: string,
    private readonly url: string | undefined,
    private readonly open: (url: string) => Promise<Pingable<P>>,
    private readonly redact: (t: string) => string,
    private readonly timeoutMs: number,
    private readonly log: (line: string) => void,
  ) {}

  private handle(url: string): Promise<Pingable<P>> {
    if (!this.opening) {
      const p = this.open(url);
      this.opening = p;
      p.catch(() => { if (this.opening === p) this.opening = null; });
    }
    return this.opening;
  }

  async health(): Promise<PostgresHealth> {
    if (!this.url) return { configured: false, ok: false };
    if (this.closed) return { configured: true, ok: false, error: 'the hub is stopping' };
    try {
      const h = await withTimeout(this.handle(this.url), this.timeoutMs);
      const info = await withTimeout(h.ping(), this.timeoutMs);
      this.note(true, info.version);
      // Only the fields of the answer, picked: whatever else a store returns stays here.
      return { configured: true, ok: true, version: String(info.version), ...(info.vector ? { vector: String(info.vector) } : {}) };
    } catch (e) {
      const error = this.redact(e instanceof Error ? e.message || e.name : String(e));
      this.note(false, error);
      return { configured: true, ok: false, error };
    }
  }

  /** Logs a change of state only (up, down), never a URL. */
  private note(ok: boolean, detail: string): void {
    if (this.wasOk === ok) return;
    this.wasOk = ok;
    this.log(ok ? `datastores: ${this.label} is up (${detail})` : `datastores: ${this.label} is down: ${detail}`);
  }

  async close(): Promise<void> {
    this.closed = true;
    const p = this.opening;
    this.opening = null;
    if (p) await p.then((h) => h.close(), () => undefined).catch(() => undefined);
  }
}

export class Datastores {
  private readonly mongo: LazyStore<{ version: string }>;
  private readonly postgres: LazyStore<{ version: string; vector?: string }>;

  constructor(config: DatastoresConfig = {}, openers: StoreOpeners = REAL_OPENERS) {
    const timeoutMs = config.timeoutMs ?? 3000;
    const log = config.log ?? ((l: string) => console.log(`[fleet-hub] ${l}`));
    const rm = redactor(config.mongoUrl);
    const rp = redactor(config.pgUrl);
    const redact = (t: string) => rp(rm(t));
    this.mongo = new LazyStore('mongo', config.mongoUrl || undefined, (u) => openers.openMongo(u, { timeoutMs }), redact, timeoutMs, log);
    this.postgres = new LazyStore('postgres', config.pgUrl || undefined, (u) => openers.openVectorStore(u, { connectTimeoutMs: timeoutMs }), redact, timeoutMs, log);
  }

  /** Both stores' health, asked at once; never throws. */
  async health(): Promise<DatastoresHealth> {
    const [mongo, postgres] = await Promise.all([this.mongo.health(), this.postgres.health()]);
    return { mongo, postgres };
  }

  /** Opens the configured stores in the background, so the log says early whether they are up. */
  start(): void { void this.health(); }

  async close(): Promise<void> { await Promise.all([this.mongo.close(), this.postgres.close()]); }
}
