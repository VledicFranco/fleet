# @fleet/vault

The owner's non-Claude secrets (an API key for a script, a site's password), encrypted at rest on the hub so sessions
can use them without the owner pasting them into prompts. Level 1 ([`architecture.md`](../../docs/standards/architecture.md)),
kind adapter: it wraps two outside things, a SQLite file through Node's built-in `node:sqlite` and the OS keychain
through `@napi-rs/keyring`, and imports only `@fleet/protocol` (the name rule). Decided in
[ADR-009](../../docs/decisions/ADR-009-a-local-vault-and-session-browsers.md).

## Interface
`@fleet/vault` (`src/index.ts`):
- `new Vault(dir, key)`: opens `<dir>/vault.db` (WAL) under a 32-byte master key. `list()` → `VaultEntry[]` (never a
  value), `entry(name)`, `put(name, value, {note?, agents?})` → `VaultEntry`, `get(name)` → value or `null`,
  `delete(name)` → whether there was one, `close()`.
- `VaultRefused` with `reason` one of `REFUSALS` (`bad_name`, `empty`, `claude_credential`, `tampered`, `wrong_key`).
- Key stores: `KeyStore` (the port), `keychainKeyStore(service, account)`, `fileKeyStore(path)`, `memoryKeyStore()`;
  `openKey({mode, keychain, file, vaultExists?})` → `{key, source: 'keychain' | 'file', reason}`; `keyModeOf(FLEET_VAULT_KEY)`;
  `KEYCHAIN_SERVICE` (`fleet-vault`); `VAULT_FILE` (`vault.db`).
- The cipher, for tests and the hub's own checks: `seal(key, name, value, agents?)` → `{nonce, ct}`, `open(key, name, nonce, ct, agents?)`.

## Boundary
Reads and writes `<dir>/vault.db`, the key file the caller names, and one OS keychain entry (service `fleet-vault`,
the account the caller names). Never reads `~/.claude` or a Claude credential, and refuses to store one (P-3). Never
calls a network, never logs: values and keys leave only as return values.

## Ports
- `KeyStore` (`kind`, `load()` → 32 bytes or `null`, `save(key)`): where the master key lives. The keychain store loads
  `@napi-rs/keyring` lazily and treats any failure (no module, no keychain service, a locked store) as "no keychain";
  the file store writes `vault.key` with mode 0600 through a temporary file and a rename (on Windows a file mode means
  nothing: the file is as private as its folder, and the hub says so); the memory store is for tests.
- The master key itself is an argument of `Vault`, so the store runs in a test with a key made there.

## Domain
- **Encryption:** AES-256-GCM (Node's crypto), a random 96-bit nonce per write, the secret's name and its agents flag as
  additional data, so a ciphertext moved to another name, or a flag flipped in `vault.db`, fails to open; a put seals the
  value again under the flag it sets. Stored: nonce, ciphertext with its 16-byte tag. **Notes are plain text**, and so
  are names and the flag itself (bound, not hidden): never put a secret in a note.
- **Fail closed:** a changed ciphertext, nonce, name or agents flag, or a wrong key, is `tampered`, never garbage or an empty value.
  A check value sealed when the file is created makes a wrong key `wrong_key` at open, before anything is written
  under it (a keychain that vanished must not split the vault between two keys).
- **What is refused:** a name that is not a `VaultName`, an empty value, a value that starts with `sk-ant-` (a Claude
  credential, P-3).
- **Which key** (`openKey`): `FLEET_VAULT_KEY=keychain` (default) uses the keychain's key; with none there, an existing
  key file is kept; with neither, a new key goes to the keychain, or to the file when the keychain cannot take it,
  with the reason. `file` uses the file only. A key of the wrong size is refused, never replaced. Once `vault.db` exists
  (`vaultExists`), a missing key is an error with the reason, never a new key: a keychain that is out for a moment must
  not leave a second key behind.

## Inside
`crypto.ts` (pure: seal, open, the refusals) ← `keys.ts` (the key stores and `openKey`) ← `vault.ts` (the SQLite
store) ← `index.ts`.

## Verification
`npm --workspace @fleet/vault test`: `vault.test.ts` (round trip, tamper with ciphertext, nonce, name, agents flag or key
fails closed, a list has no values, the refusals, two writes use two nonces, a wrong key at open, replacing keeps the note) and
`keys.test.ts` (the file store's mode and atomic write, a file of the wrong size refused, `openKey`'s choices and
reasons, a keychain that throws counts as none, no new key once `vault.db` exists). The hub's use is covered by its own tests (`hub/src/api/vault.test.ts`).

## Observability
None of its own: it returns values or throws `VaultRefused` with a closed reason and the secret's name, never its value.
`openKey` returns where the key came from and why; the hub logs that (never the key) and audits every use by name
(`audit.vault.*`).

## Documentation
[ADR-009](../../docs/decisions/ADR-009-a-local-vault-and-session-browsers.md) (why this shape), [`docs/spec.md`](../../docs/spec.md)
«Vault» (routes, the session credential, `FLEET_VAULT_KEY`).
