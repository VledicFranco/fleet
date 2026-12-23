// @fleet/vault's door (ADR-010): the encrypted store of the owner's non-Claude secrets, the key stores its master key
// lives in, and the cipher.
export { Vault, VAULT_FILE } from './vault.ts';
export { VaultRefused, seal, open, type Refusal } from './crypto.ts';
export {
  KEYCHAIN_SERVICE, keychainKeyStore, fileKeyStore, keyModeOf, openKey,
  type KeyStore, type KeyringModule, type OpenedKey,
} from './keys.ts';
