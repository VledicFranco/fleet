// The library's key store, kept by the hub: this process may write no file. A write is done when the hub says it is on
// disk, as the library needs (it tells WhatsApp «received» only after the keys of a message are kept). What arrives while
// one write is under way goes in the next, together.
import type { KeyRow, ToDevice } from '../wire.ts';

/** What the hub is asked, by number. */
export type Asked = { say: 'get'; n: number; type: string; ids: string[] } | { say: 'keep'; n: number; creds?: string; keys: KeyRow[] };
export interface Codec { pack(value: unknown): string; unpack(type: string, text: string): unknown }
type Values = Record<string, Record<string, unknown> | undefined>;
interface Batch { creds?: string; keys: Map<string, KeyRow>; done: Array<() => void>; failed: Array<(e: Error) => void> }

/**
 * Not kept, and absent when asked for: secrets that open what is said later about a message, such as a vote (one for every
 * message there is; the library remembers the latest), and tokens needed only to write to somebody.
 */
const NOT_KEPT = new Set(['message-secret', 'tctoken']);
/** Records in one message to the hub: each is written to disk while the hub does nothing else. */
const AT_ONCE = 300;

export class Keys {
  private n = 0;
  private readonly asking = new Map<number, { done(values: Record<string, string>): void; failed(e: Error): void }>();
  private waiting: Batch | null = null;
  private writing = false;

  private readonly ask: (m: Asked) => void;
  private readonly codec: Codec;
  constructor(ask: (m: Asked) => void, codec: Codec) { this.ask = ask; this.codec = codec; }

  /** The hub's answer to one of these. */
  heard(m: Extract<ToDevice, { n: number }>): void {
    const a = this.asking.get(m.n);
    this.asking.delete(m.n);
    if (m.tell === 'failed') a?.failed(new Error('the hub could not keep it')); else a?.done(m.tell === 'got' ? m.values : {});
  }

  /** The device's own identity, as text. */
  creds(text: string): Promise<void> { return this.keep([], text); }

  async get(type: string, ids: string[]): Promise<Record<string, unknown>> {
    if (NOT_KEPT.has(type) || !ids.length) return {};
    const got = await this.request((n) => ({ say: 'get', n, type, ids }));
    return Object.fromEntries(Object.entries(got).map(([id, text]) => [id, this.codec.unpack(type, text)]));
  }

  async set(data: Values): Promise<void> {
    const rows = Object.entries(data).filter(([type]) => !NOT_KEPT.has(type))
      .flatMap(([type, values]) => Object.entries(values ?? {}).map(([id, v]) => ({ type, id, value: (v ?? null) === null ? null : this.codec.pack(v) })));
    if (rows.length) await this.keep(rows);
  }

  private keep(rows: KeyRow[], creds?: string): Promise<void> {
    const w: Batch = (this.waiting ??= { keys: new Map(), done: [], failed: [] });
    for (const r of rows) w.keys.set(`${r.type} ${r.id}`, r);
    if (creds !== undefined) w.creds = creds;
    const kept = new Promise<void>((done, failed) => { w.done.push(done); w.failed.push(failed); });
    // After what else this turn has to write.
    if (!this.writing) { this.writing = true; queueMicrotask(() => void this.write()); }
    return kept;
  }

  private async write(): Promise<void> {
    while (this.waiting) {
      const w = this.waiting;
      this.waiting = null;
      const rows = [...w.keys.values()];
      try {
        // The keys before the identity that counts on them.
        do {
          const keys = rows.splice(0, AT_ONCE), creds = rows.length ? undefined : w.creds;
          await this.request((n) => ({ say: 'keep', n, keys, ...(creds === undefined ? {} : { creds }) }));
        } while (rows.length);
        for (const f of w.done) f();
      } catch (e) { for (const f of w.failed) f(e as Error); }
    }
    this.writing = false;
  }

  private request(make: (n: number) => Asked): Promise<Record<string, string>> {
    const n = ++this.n;
    return new Promise((done, failed) => { this.asking.set(n, { done, failed }); this.ask(make(n)); });
  }
}
