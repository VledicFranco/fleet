// What the hub keeps of every connection (ADR-017 §5): its settings and grants in the clear, and all the rest (what was
// read, the plugin's own collections) sealed with a key of the connection's own, which lies in the vault closed to agents
// and is deleted with it. A value that does not open or does not parse is absent and stays in the file (ADR-016).
import crypto from 'node:crypto';
import { collectionOf, z, type Collection } from '@fleet/plugin-kit';
import { pluginKeyName, pluginSecretName } from '@fleet/protocol';
import { open, seal, type Vault } from '@fleet/vault';

import type { Db, FeatureState } from '../store/index.ts';

const Row = z.object({
  id: z.string(), plugin: z.string(), title: z.string(), enabled: z.boolean(),
  words: z.enum(['kept', 'summary', 'lysica']),
  /** As the owner gave it: what this release does not know stays for the one that does. */
  config: z.record(z.string(), z.unknown()),
  /** The secret fields that are set: their values are in the vault. */
  secrets: z.array(z.string()),
  createdAt: z.string(),
  /** Its domain, by the id in the owner's file, and what the owner wrote it is for (E-5): absent on every row from before. */
  domain: z.string().optional(),
  purpose: z.string().optional(),
});
export type Row = z.infer<typeof Row>;
/** A row whole: what a later release added to it stays through a change made here. */
const readRow = (v: unknown): Row => Row.loose().parse(v);
/** Its domain and purpose as the page is told them: left out where the owner gave none. */
export const placeOf = ({ domain, purpose }: Row): Pick<Row, 'domain' | 'purpose'> => ({ ...(domain === undefined ? {} : { domain }), ...(purpose === undefined ? {} : { purpose }) });

const Sealed = z.object({ n: z.string(), c: z.string() });
type Sealed = z.infer<typeof Sealed>;
const Read = z.object({ at: z.string().nullable(), data: z.unknown() });

export type StateOf = Pick<Db, 'state'>;
export type Secrets = Pick<Vault, 'get' | 'put' | 'delete' | 'list'>;

/** A connection's id: short, so that it and a field's name fit in the vault's 64 characters. */
export const newId = (): string => `c${crypto.randomBytes(5).toString('hex')}`;

export class PluginStore {
  private readonly rows: FeatureState<Row>;
  private readonly keys = new Map<string, Buffer>();

  constructor(private readonly db: StateOf, private readonly vault: Secrets) { this.rows = db.state('plugins.connections', readRow); }

  connections(): Row[] { return [...this.rows.all().values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)); }
  get(id: string): Row | null { return this.rows.get(id); }
  put(row: Row): void { this.rows.set(row.id, row); }

  /** Everything of it, gone: its secrets, its key (so what a backup still holds cannot be read), its data, its row. */
  remove(id: string): void {
    for (const s of this.vault.list()) if (s.name.startsWith(pluginSecretName(id, ''))) this.vault.delete(s.name);
    this.vault.delete(pluginKeyName(id));
    this.keys.delete(id);
    this.kept(id).clear();
    this.rows.delete(id);
  }

  secret(id: string, name: string): string | null { return this.vault.get(pluginSecretName(id, name)); }

  /** Closed to agents, always. `note` says on the owner's vault page whose it is. */
  saveSecret(id: string, name: string, value: string | null, note: string): void {
    if (value === null) this.vault.delete(pluginSecretName(id, name));
    else this.vault.put(pluginSecretName(id, name), value, { note, agents: false });
  }

  /** What was last read, and when; `at` null: not known to be whole. */
  read(id: string): { at: Date | null; data: unknown } | null {
    const v = this.unseal(id, 'data', this.kept(id).get('data'));
    const r = Read.safeParse(v);
    return r.success ? { at: r.data.at ? new Date(r.data.at) : null, data: r.data.data } : null;
  }

  keep(id: string, at: Date | null, data: unknown): void { this.kept(id).set('data', this.seal(id, 'data', { at: at?.toISOString() ?? null, data })); }

  /** One of the plugin's own collections. */
  collection<T>(id: string, name: string, parse: (v: unknown) => T): Collection<T> {
    const kept = this.kept(id);
    const own = `own/${collectionOf(name)}/`;
    const key = (k: string) => own + k;
    const value = (k: string, v: Sealed | null): T | null => { const x = this.unseal(id, k, v); if (x === undefined) return null; try { return parse(x); } catch { return null; } };
    return {
      get: (k) => value(key(k), kept.get(key(k))),
      set: (k, v) => kept.set(key(k), this.seal(id, key(k), v)),
      delete: (k) => kept.delete(key(k)),
      all: () => {
        const out = new Map<string, T>();
        const prefix = key('');
        for (const [k, v] of kept.all()) { if (!k.startsWith(prefix)) continue; const x = value(k, v); if (x !== null) out.set(k.slice(prefix.length), x); }
        return out;
      },
    };
  }

  private kept(id: string): FeatureState<Sealed> { return this.db.state(`plugins.kept.${id}`, (v) => Sealed.parse(v)); }

  private key(id: string): Buffer {
    const known = this.keys.get(id);
    if (known) return known;
    let hex = this.vault.get(pluginKeyName(id));
    if (!hex) {
      hex = crypto.randomBytes(32).toString('hex');
      this.vault.put(pluginKeyName(id), hex, { note: 'Seals what a connection of Fleet keeps. Deleting it logs that connection out.', agents: false });
    }
    const key = Buffer.from(hex, 'hex');
    this.keys.set(id, key);
    return key;
  }

  private seal(id: string, at: string, value: unknown): Sealed {
    const s = seal(this.key(id), `${id}/${at}`, JSON.stringify(value));
    return { n: s.nonce.toString('base64'), c: s.ct.toString('base64') };
  }

  private unseal(id: string, at: string, v: Sealed | null): unknown {
    if (!v) return undefined;
    try { return JSON.parse(open(this.key(id), `${id}/${at}`, Buffer.from(v.n, 'base64'), Buffer.from(v.c, 'base64'))); } catch { return undefined; }
  }
}
