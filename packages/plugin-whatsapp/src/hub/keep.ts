// What this connection keeps on disk, each thing sealed by the hub: the linked device's identity and keys, which nobody can
// give again and which could write as the owner, and who is who and what was said, which WhatsApp sends once. Many small
// things share a row: a row is one write to disk, and the hub does nothing else meanwhile.
import { ref, z, type Collection, type PluginContext } from '@fleet/plugin-kit';
import { Me, Said, type KeyRow } from '../wire.ts';
import type { Book, Dirty, Kept } from './book.ts';

type Ctx = PluginContext<unknown, unknown>;

const Heard: z.ZodType<Kept> = Said.extend({ heard: z.number().optional() });
/** Reads what it can of a row, and leaves out the rest. */
const rowsOf = <T>(one: z.ZodType<T>) => (v: unknown): Record<string, T> => Object.fromEntries(
  Object.entries(z.record(z.string(), z.unknown()).parse(v)).flatMap(([k, x]) => { const r = one.safeParse(x); return r.success ? [[k, r.data]] : []; }),
);

/** Small values by key, several in a row. */
export class Shelf<T> {
  constructor(private readonly rows: Collection<Record<string, T>>, private readonly rowOf: (key: string) => string) {}

  get(keys: readonly string[]): Record<string, T> {
    const rows = new Map<string, Record<string, T>>();
    const out: Record<string, T> = {};
    for (const k of keys) {
      const at = this.rowOf(k);
      const row = rows.get(at) ?? this.rows.get(at) ?? {};
      rows.set(at, row);
      if (Object.hasOwn(row, k)) out[k] = row[k];
    }
    return out;
  }

  /** null forgets one. On disk when this returns. */
  put(changes: ReadonlyArray<readonly [string, T | null]>): void {
    const rows = new Map<string, Array<readonly [string, T | null]>>();
    for (const c of changes) rows.set(this.rowOf(c[0]), [...(rows.get(this.rowOf(c[0])) ?? []), c]);
    for (const [at, some] of rows) {
      const row = new Map(Object.entries(this.rows.get(at) ?? {}));
      for (const [k, v] of some) if (v === null) row.delete(k); else row.set(k, v);
      if (row.size) this.rows.set(at, Object.fromEntries(row)); else this.rows.delete(at);
    }
  }

  all(): Map<string, T> { return new Map([...this.rows.all().values()].flatMap((row) => Object.entries(row))); }
  clear(): void { for (const at of this.rows.all().keys()) this.rows.delete(at); }
}

const SHARDS = 32;
const shard = (key: string): string => String(parseInt(Buffer.from(ref(key)).toString('hex').slice(0, 6), 16) % SHARDS);

/** Keys there are hundreds of at once: the first link makes 800 of the first kind, and one of the second for each contact. */
export function keyRow(key: string): string {
  const [type, id] = [key.slice(0, key.indexOf(' ')), key.slice(key.indexOf(' ') + 1)];
  if (type === 'pre-key') return `${type} ${Math.floor(Number(id) / 100)}`;
  return type === 'lid-mapping' || type === 'device-list' ? `${type} ${shard(id)}` : key;
}

const Text = z.string();
/** The device's identity and its keys, as text only the device reads. */
export class KeyRing {
  private readonly creds: Collection<{ text: string }>;
  private readonly keys: Shelf<string>;
  constructor(ctx: Ctx) {
    this.creds = ctx.state('creds', (v) => z.object({ text: Text }).parse(v));
    this.keys = new Shelf(ctx.state('keys', rowsOf(Text)), keyRow);
  }

  identity(): string | null { return this.creds.get('creds')?.text ?? null; }
  get(type: string, ids: readonly string[]): Record<string, string> {
    return Object.fromEntries(Object.entries(this.keys.get(ids.map((id) => `${type} ${id}`))).map(([k, v]) => [k.slice(type.length + 1), v]));
  }
  keep(rows: readonly KeyRow[], creds?: string): void {
    this.keys.put(rows.map((r) => [`${r.type} ${r.id}`, r.value] as const));
    if (creds !== undefined) this.creds.set('creds', { text: creds });
  }
  /** The identity first: without it the keys are nobody's. */
  wipe(): void { this.creds.delete('creds'); this.keys.clear(); }
}

const Whose = z.object({ me: Me, /** The phone's history has come once. */ read: z.boolean() });
export type Whose = z.infer<typeof Whose>;
const Place = z.object({ name: z.string().optional(), archived: z.boolean().optional(), mutedUntil: z.number().nullable().optional() });
const Person = z.object({ saved: z.string().optional(), own: z.string().optional() });

/** The book on disk: read whole when the connection opens, then written as it changes. */
export class BookShelf {
  private readonly whose: Collection<Whose>;
  private readonly places: Shelf<z.infer<typeof Place>>;
  private readonly people: Shelf<z.infer<typeof Person>>;
  private readonly same: Shelf<string>;
  /** A conversation's messages are one row. */
  private readonly said: Collection<Kept[]>;

  constructor(ctx: Ctx) {
    this.whose = ctx.state('whose', (v) => Whose.parse(v));
    this.places = new Shelf(ctx.state('places', rowsOf(Place)), shard);
    this.people = new Shelf(ctx.state('people', rowsOf(Person)), shard);
    this.same = new Shelf(ctx.state('same', rowsOf(Text)), shard);
    this.said = ctx.state('said', (v) => z.array(z.unknown()).parse(v).flatMap((m) => { const r = Heard.safeParse(m); return r.success ? [r.data] : []; }));
  }

  owner(): Whose | null { return this.whose.get('whose'); }
  own(w: Whose): void { this.whose.set('whose', w); }

  load(): Book {
    const said = new Map([...this.said.all().values()].filter((all) => all.length).map((all) => [all[0].chat, new Map(all.map((m) => [m.id, m]))]));
    return { places: this.places.all(), people: this.people.all(), same: this.same.all(), said };
  }

  save(book: Book, dirty: Dirty): void {
    this.same.put([...dirty.same].map((id) => [id, book.same.get(id) ?? null] as const));
    this.people.put([...dirty.people].map((id) => [id, book.people.get(id) ?? null] as const));
    this.places.put([...dirty.places].map((id) => [id, book.places.get(id) ?? null] as const));
    for (const chat of dirty.said) {
      const all = book.said.get(chat);
      if (all?.size) this.said.set(ref(chat), [...all.values()]); else this.said.delete(ref(chat));
    }
  }

  wipe(): void {
    for (const s of [this.places, this.people, this.same]) s.clear();
    for (const k of this.said.all().keys()) this.said.delete(k);
    this.whose.delete('whose');
  }
}
