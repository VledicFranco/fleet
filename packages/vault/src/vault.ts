// The vault's store (ADR-009): one row per secret in <dir>/vault.db (node:sqlite, WAL): its name, note, agents flag,
// nonce and ciphertext. A list never carries a value; a value is decrypted only by get(). The agents flag is sealed with
// the value (additional data), so a flag flipped in the file makes get() fail closed, and list() shows that row as
// tampered with its sealed flag; the note is plain text. A check
// value sealed when the file is created proves, at every open, that the key is the one the secrets were written with.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { VaultEntry } from '@fleet/protocol';
import { mustName, mustValue, open, seal, VaultRefused } from './crypto.ts';

type Row = Record<string, unknown>;
/** The store's file in the hub's data dir. While it exists, openKey must never make a new key (keys.ts). */
export const VAULT_FILE = 'vault.db';
/** The check value's additional data: not a VaultName (it starts with a NUL), so no secret can share it. */
const CHECK_NAME = '\u0000fleet-vault-check';
const CHECK_VALUE = 'fleet-vault';

export class Vault {
  private readonly db: DatabaseSync;

  constructor(dir: string, private readonly key: Buffer) {
    fs.mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(path.join(dir, VAULT_FILE));
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, note TEXT NOT NULL, agents INTEGER NOT NULL, nonce BLOB NOT NULL, ct BLOB NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, nonce BLOB NOT NULL, ct BLOB NOT NULL);
    `);
    try {
      this.checkKey();
    } catch (e) {
      this.db.close();
      throw e;
    }
  }

  private checkKey(): void {
    const r = this.db.prepare("SELECT nonce, ct FROM meta WHERE k = 'check'").get() as Row | undefined;
    if (!r) {
      const s = seal(this.key, CHECK_NAME, CHECK_VALUE);
      this.db.prepare("INSERT INTO meta (k, nonce, ct) VALUES ('check', ?, ?)").run(s.nonce, s.ct);
      return;
    }
    let ok = false;
    try { ok = open(this.key, CHECK_NAME, Buffer.from(r.nonce as Uint8Array), Buffer.from(r.ct as Uint8Array)) === CHECK_VALUE; } catch { ok = false; }
    if (!ok) throw new VaultRefused('wrong_key', 'the vault key is not the one vault.db was written with (did the key move between the OS keychain and the key file?)');
  }

  /**
   * A row as an entry, its agents flag checked against the one sealed with its value: a row that does not open with the
   * flag the file shows is tampered, and its flag is the sealed one (the other value, if the record opens with that),
   * or false when neither opens. The value itself is decrypted only to check, never returned.
   */
  private toEntry(r: Row): VaultEntry {
    const name = String(r.name);
    const e: VaultEntry = { name, note: String(r.note), agents: Number(r.agents) === 1, updatedAt: String(r.updated_at) };
    const opens = (agents: boolean) => {
      try { open(this.key, name, Buffer.from(r.nonce as Uint8Array), Buffer.from(r.ct as Uint8Array), agents); return true; } catch { return false; }
    };
    if (opens(e.agents)) return e;
    return { ...e, agents: !e.agents && opens(true), tampered: true };
  }

  /** Every secret's name, note and flag (the sealed one: a tampered row says so), by name; never a value. */
  list(): VaultEntry[] {
    return (this.db.prepare('SELECT name, note, agents, nonce, ct, updated_at FROM secrets ORDER BY name').all() as Row[]).map((r) => this.toEntry(r));
  }

  entry(name: string): VaultEntry | null {
    const r = this.db.prepare('SELECT name, note, agents, nonce, ct, updated_at FROM secrets WHERE name = ?').get(name) as Row | undefined;
    return r ? this.toEntry(r) : null;
  }

  /**
   * Adds or replaces a secret, sealed with a fresh nonce. On a replace, a note or flag not given stays as it was (the flag
   * sealed with the old value, never one changed in the file: entry() checks it); a new secret has no note and is open
   * to agents.
   */
  put(name: string, value: string, o: { note?: string; agents?: boolean } = {}, now = new Date()): VaultEntry {
    mustName(name);
    mustValue(value);
    const was = this.entry(name);
    const note = o.note ?? was?.note ?? '';
    const agents = o.agents ?? was?.agents ?? true;
    const s = seal(this.key, name, value, agents);
    const at = now.toISOString();
    this.db.prepare(`INSERT INTO secrets (name, note, agents, nonce, ct, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET note = excluded.note, agents = excluded.agents, nonce = excluded.nonce, ct = excluded.ct, updated_at = excluded.updated_at`)
      .run(name, note, agents ? 1 : 0, s.nonce, s.ct, at);
    return { name, note, agents, updatedAt: at };
  }

  /**
   * The secret's value, or null when there is none. A record that does not decrypt (its ciphertext, nonce, name or
   * agents flag changed in the file) throws `tampered`.
   */
  get(name: string): string | null {
    const r = this.db.prepare('SELECT nonce, ct, agents FROM secrets WHERE name = ?').get(name) as Row | undefined;
    if (!r) return null;
    return open(this.key, name, Buffer.from(r.nonce as Uint8Array), Buffer.from(r.ct as Uint8Array), Number(r.agents) === 1);
  }

  /** Removes a secret; false when there was none. */
  delete(name: string): boolean {
    return Number(this.db.prepare('DELETE FROM secrets WHERE name = ?').run(name).changes) > 0;
  }

  close(): void { this.db.close(); }
}
