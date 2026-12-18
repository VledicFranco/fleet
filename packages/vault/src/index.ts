// @fleet/vault's door (ADR-010): the encrypted store of the owner's non-Claude secrets, the key stores its master key
// lives in, and the cipher.
export { Vault, VAULT_FILE } from './vault.ts';
export { REFUSALS, VaultRefused, seal, open, KEY_BYTES, type Refusal, type Sealed } from './crypto.ts';
export {
  KEYCHAIN_SERVICE, KeyStoreUnavailable, keychainKeyStore, fileKeyStore, memoryKeyStore, keyModeOf, openKey,
  type KeyStore, type KeyMode, type KeyringModule, type OpenedKey,
} from './keys.ts';
