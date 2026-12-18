// Where the vault's master key lives (ADR-009): the OS keychain through @napi-rs/keyring (DPAPI on Windows, Keychain on
// macOS, Secret Service on Linux), a 0600 key file, or memory (tests); and openKey, which picks one the way
// FLEET_VAULT_KEY says and reports why. A stored key of the wrong size is refused, never replaced: replacing it would
// make every secret written under it unreadable.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { KEY_BYTES } from './crypto.ts';

/** The OS keychain entry's service (docs/spec.md «Vault»); its account is the hub's data dir. */
export const KEYCHAIN_SERVICE = 'fleet-vault';

/** The store cannot be used at all (no keychain module or service, a locked store): not the same as "holds no key". */
export class KeyStoreUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeyStoreUnavailable';
  }
}

/** The port: where a master key is kept. `load` gives the key or null when there is none, and throws when unusable. */
export interface KeyStore {
  readonly kind: 'keychain' | 'file' | 'memory';
  load(): Buffer | null;
  save(key: Buffer): void;
}

const wrongSize = (where: string, n: number) => new Error(`${where} holds ${n} bytes, not a ${KEY_BYTES}-byte vault key: refusing to replace it (move it away to start a new vault)`);

/** The slice of @napi-rs/keyring this store uses. */
interface KeyringEntry { getPassword(): string | null; setPassword(p: string): void }
export type KeyringModule = { Entry: new (service: string, account: string) => KeyringEntry };

function loadKeyring(): KeyringModule {
  return createRequire(import.meta.url)('@napi-rs/keyring') as KeyringModule;
}

/** The OS keychain. The module is loaded on first use; any failure to load or reach it is `KeyStoreUnavailable`. */
export function keychainKeyStore(service: string, account: string, keyring: () => KeyringModule = loadKeyring): KeyStore {
  let entry: KeyringEntry | null = null;
  const reach = <T,>(what: string, f: (e: KeyringEntry) => T): T => {
    try {
      entry ??= new (keyring().Entry)(service, account);
      return f(entry);
    } catch (e) {
      throw new KeyStoreUnavailable(`the OS keychain could not ${what} (${e instanceof Error ? e.message : String(e)})`);
    }
  };
  return {
    kind: 'keychain',
    load() {
      const stored = reach('be read', (e) => e.getPassword());
      if (stored === null || stored === undefined || stored === '') return null;
      const key = Buffer.from(stored, 'base64');
      if (key.length !== KEY_BYTES) throw wrongSize(`the keychain entry ${service}/${account}`, key.length);
      return key;
    },
    save(key) {
      reach('be written', (e) => e.setPassword(key.toString('base64')));
    },
  };
}

/** A key file: 32 raw bytes, mode 0600, written to a temporary file and renamed into place; never overwritten. */
export function fileKeyStore(file: string): KeyStore {
  return {
    kind: 'file',
    load() {
      let key: Buffer;
      try { key = fs.readFileSync(file); } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw e;
      }
      if (key.length !== KEY_BYTES) throw wrongSize(file, key.length);
      // `mode` applies only when the file is created; it may have been copied back world-readable.
      try { fs.chmodSync(file, 0o600); } catch { /* not ours to fix: reading still works */ }
      return key;
    },
    save(key) {
      if (key.length !== KEY_BYTES) throw new Error(`a vault key is ${KEY_BYTES} bytes`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.existsSync(file)) throw new Error(`${file} exists already: refusing to replace a vault key`);
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      try {
        const fd = fs.openSync(tmp, 'wx', 0o600);
        try { fs.writeSync(fd, key); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        fs.renameSync(tmp, file);
      } catch (e) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
    },
  };
}

/** A key kept in memory, for tests. */
export function memoryKeyStore(initial: Buffer | null = null): KeyStore {
  let key = initial;
  return { kind: 'memory', load: () => key, save: (k) => { key = Buffer.from(k); } };
}

export type KeyMode = 'keychain' | 'file';

/** FLEET_VAULT_KEY: `file`, or `keychain` (the default; anything else falls back to it and says so). */
export function keyModeOf(v: string | undefined): { mode: KeyMode; warning: string | null } {
  if (v === 'file') return { mode: 'file', warning: null };
  if (v === undefined || v === '' || v === 'keychain') return { mode: 'keychain', warning: null };
  return { mode: 'keychain', warning: `FLEET_VAULT_KEY=${v} is not keychain or file: using keychain` };
}

export interface OpenedKey { key: Buffer; source: 'keychain' | 'file' | 'memory'; reason: string }

/**
 * The master key, the way `mode` says. keychain: the keychain's key; with none there, an existing key file is kept (the
 * secrets written under it stay readable); with neither, a new key goes to the keychain, or to the file when the
 * keychain cannot take it. file: the file's key, or a new one there. `vaultExists` (vault.db is there already): a new
 * key is never made, since it could not open what is stored; this throws with the reason instead, so a keychain that is
 * out for a moment cannot leave a second key behind.
 */
export function openKey(o: { mode: KeyMode; keychain: KeyStore; file: KeyStore; vaultExists?: boolean }): OpenedKey {
  const fresh = (reason: string) => {
    if (o.vaultExists) throw new Error(`${reason}, but vault.db exists already: refusing to make a new key that could not open it (bring the key back, or move vault.db away to start a new vault)`);
    return crypto.randomBytes(KEY_BYTES);
  };
  const inFile = (reason: string): OpenedKey => {
    const k = o.file.load();
    if (k) return { key: k, source: o.file.kind, reason };
    const made = fresh(`${reason}; no key file`);
    o.file.save(made);
    return { key: made, source: o.file.kind, reason: `${reason}; a new key was made` };
  };
  if (o.mode === 'file') return inFile('FLEET_VAULT_KEY=file');
  let held: Buffer | null;
  try { held = o.keychain.load(); } catch (e) {
    if (e instanceof KeyStoreUnavailable) return inFile(`no usable OS keychain: ${e.message}`);
    throw e;
  }
  if (held) return { key: held, source: o.keychain.kind, reason: 'the OS keychain' };
  const old = o.file.load();
  if (old) return { key: old, source: o.file.kind, reason: 'the OS keychain holds no vault key and a key file exists: kept, so what it encrypted stays readable' };
  const made = fresh('the OS keychain holds no vault key and there is no key file');
  try {
    o.keychain.save(made);
  } catch (e) {
    if (!(e instanceof KeyStoreUnavailable)) throw e;
    o.file.save(made);
    return { key: made, source: o.file.kind, reason: `no usable OS keychain: ${e.message}; a new key was made` };
  }
  // Read back: a keychain that took the write but gives back something else must stop the hub, not split the vault.
  if (!o.keychain.load()?.equals(made)) throw new Error('the OS keychain did not keep the vault key it was given');
  return { key: made, source: o.keychain.kind, reason: 'the OS keychain; a new key was made' };
}
