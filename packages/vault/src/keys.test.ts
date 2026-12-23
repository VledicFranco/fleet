import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileKeyStore, keychainKeyStore, keyModeOf, openKey, type KeyStore, type KeyringModule } from './index.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-vault-keys-'));

/** A keychain stand-in: a map, or one whose every call throws (no service, a locked store). */
function fakeKeyring(o: { broken?: boolean; store?: Map<string, string> } = {}): KeyringModule {
  const store = o.store ?? new Map<string, string>();
  return {
    Entry: class {
      constructor(private readonly s: string, private readonly a: string) { if (o.broken) throw new Error('no secret service'); }
      getPassword() { return store.get(`${this.s}/${this.a}`) ?? null; }
      setPassword(p: string) { store.set(`${this.s}/${this.a}`, p); }
    },
  };
}

test('the key file: 32 bytes, mode 0600, written through a temporary file, never overwritten, wrong size refused', () => {
  const dir = tmp();
  try {
    const file = path.join(dir, 'sub', 'vault.key');
    const fks = fileKeyStore(file);
    assert.equal(fks.load(), null);
    const k = crypto.randomBytes(32);
    fks.save(k);
    assert.ok(fks.load()!.equals(k));
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['vault.key'], 'no temporary file is left behind');
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.throws(() => fks.save(crypto.randomBytes(32)), /refusing to replace/);
    assert.ok(fks.load()!.equals(k), 'the first key is still there');
    fs.writeFileSync(path.join(dir, 'short.key'), Buffer.alloc(16));
    assert.throws(() => fileKeyStore(path.join(dir, 'short.key')).load(), /16 bytes/);
    // A failed write leaves neither a key nor a temporary file.
    const blocked = path.join(dir, 'blocked');
    fs.writeFileSync(blocked, 'a file where a folder should be');
    assert.throws(() => fileKeyStore(path.join(blocked, 'vault.key')).save(k));
    assert.deepEqual(fs.readdirSync(dir).sort(), ['blocked', 'short.key', 'sub']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the keychain store keeps the key as base64 under service/account; any failure counts as no keychain', () => {
  const store = new Map<string, string>();
  const kc = keychainKeyStore('fleet-vault', '/data/hub', () => fakeKeyring({ store }));
  assert.equal(kc.load(), null);
  const k = crypto.randomBytes(32);
  kc.save(k);
  assert.equal(store.get('fleet-vault//data/hub'), k.toString('base64'));
  assert.ok(kc.load()!.equals(k));
  store.set('fleet-vault//data/hub', Buffer.alloc(8).toString('base64'));
  assert.throws(() => kc.load(), /8 bytes/, 'a wrong-size entry is refused, not replaced');
  const missing = keychainKeyStore('s', 'a', () => { throw new Error('Cannot find module @napi-rs/keyring'); });
  assert.throws(() => missing.load(), { name: 'KeyStoreUnavailable' });
});

test('openKey: keychain by default, the file when there is none (with the reason), an existing file kept', () => {
  const dir = tmp();
  try {
    const store = new Map<string, string>();
    const good = () => keychainKeyStore('fleet-vault', 'acc', () => fakeKeyring({ store }));
    const broken = keychainKeyStore('fleet-vault', 'acc', () => fakeKeyring({ broken: true }));
    const file = path.join(dir, 'vault.key');

    const first = openKey({ mode: 'keychain', keychain: good(), file: fileKeyStore(file) });
    assert.equal(first.source, 'keychain');
    assert.ok(!fs.existsSync(file));
    const again = openKey({ mode: 'keychain', keychain: good(), file: fileKeyStore(file) });
    assert.ok(again.key.equals(first.key) && again.source === 'keychain');

    const fallback = openKey({ mode: 'keychain', keychain: broken, file: fileKeyStore(file) });
    assert.equal(fallback.source, 'file');
    assert.match(fallback.reason, /no usable OS keychain.*no secret service/);
    assert.ok(fs.readFileSync(file).equals(fallback.key));

    // The keychain comes back empty (another machine user, a cleared store): the existing file is kept.
    const kept = openKey({ mode: 'keychain', keychain: keychainKeyStore('fleet-vault', 'other', () => fakeKeyring({ store })), file: fileKeyStore(file) });
    assert.ok(kept.key.equals(fallback.key) && kept.source === 'file');
    assert.match(kept.reason, /key file exists/);

    const forced = openKey({ mode: 'file', keychain: good(), file: fileKeyStore(file) });
    assert.ok(forced.key.equals(fallback.key) && forced.reason === 'FLEET_VAULT_KEY=file');

    // A keychain that accepts a write and gives back something else stops here, rather than splitting the vault.
    const liar: KeyStore = { kind: 'keychain', load: () => null, save: () => undefined };
    assert.throws(() => openKey({ mode: 'keychain', keychain: liar, file: fileKeyStore(path.join(dir, 'none.key')) }), /did not keep/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('openKey: once vault.db exists, a missing key is an error with the reason, never a new key in the keychain or file', () => {
  const dir = tmp();
  try {
    const store = new Map<string, string>();
    const file = path.join(dir, 'vault.key');
    // The keychain is out for a moment, and there is no key file: no key file is made.
    const broken = keychainKeyStore('fleet-vault', 'acc', () => fakeKeyring({ broken: true }));
    assert.throws(() => openKey({ mode: 'keychain', keychain: broken, file: fileKeyStore(file), vaultExists: true }), /no usable OS keychain.*vault\.db exists already/);
    assert.ok(!fs.existsSync(file), 'no key file was left behind');
    // The keychain answers but is empty, and there is no key file: no keychain entry is made.
    const empty = keychainKeyStore('fleet-vault', 'acc', () => fakeKeyring({ store }));
    assert.throws(() => openKey({ mode: 'keychain', keychain: empty, file: fileKeyStore(file), vaultExists: true }), /holds no vault key.*vault\.db exists already/);
    assert.equal(store.size, 0, 'no keychain entry was made');
    // FLEET_VAULT_KEY=file with the file gone.
    assert.throws(() => openKey({ mode: 'file', keychain: empty, file: fileKeyStore(file), vaultExists: true }), /vault\.db exists already/);
    assert.ok(!fs.existsSync(file));
    // A key that is there still opens it.
    const k = crypto.randomBytes(32);
    store.set('fleet-vault/acc', k.toString('base64'));
    assert.ok(openKey({ mode: 'keychain', keychain: empty, file: fileKeyStore(file), vaultExists: true }).key.equals(k));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('FLEET_VAULT_KEY: keychain by default, file when asked, anything else keychain with a warning', () => {
  assert.deepEqual(keyModeOf(undefined), { mode: 'keychain', warning: null });
  assert.deepEqual(keyModeOf('file'), { mode: 'file', warning: null });
  assert.equal(keyModeOf('vault').mode, 'keychain');
  assert.match(keyModeOf('vault').warning ?? '', /not keychain or file/);
});
