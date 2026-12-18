// The vault's cipher (ADR-009): AES-256-GCM with Node's crypto, a random 96-bit nonce per write and the secret's name
// (and, for a secret, its agents flag) as additional data, so a ciphertext copied under another name, or a flag flipped
// in the file, fails to open. Also what a value may not be (P-3) and the closed reasons the vault refuses with. No I/O.
import crypto from 'node:crypto';
import { VaultName } from '@fleet/protocol';

/** Why the vault said no. A message names the secret at most, never its value. */
export const REFUSALS = ['bad_name', 'empty', 'claude_credential', 'tampered', 'wrong_key'] as const;
export type Refusal = (typeof REFUSALS)[number];

export class VaultRefused extends Error {
  constructor(readonly reason: Refusal, message: string) {
    super(message);
    this.name = 'VaultRefused';
  }
}

export const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** A sealed value: the nonce and the ciphertext with GCM's tag at its end. */
export interface Sealed { nonce: Buffer; ct: Buffer }

function mustKey(key: Buffer): void {
  if (key.length !== KEY_BYTES) throw new Error(`the vault key must be ${KEY_BYTES} bytes`);
}

/**
 * The additional data a value is bound to: its name, and its agents flag when given (a name cannot hold a NUL, so the
 * two never run together).
 */
function additionalData(name: string, agents: boolean | undefined): Buffer {
  return Buffer.from(agents === undefined ? name : `${name}\u0000agents=${agents ? 1 : 0}`, 'utf8');
}

/** Encrypts `value` for `name` (and its agents flag, when given) under `key`, with a fresh random nonce. */
export function seal(key: Buffer, name: string, value: string, agents?: boolean): Sealed {
  mustKey(key);
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
  c.setAAD(additionalData(name, agents));
  const ct = Buffer.concat([c.update(value, 'utf8'), c.final(), c.getAuthTag()]);
  return { nonce, ct };
}

/** Decrypts what `seal` made for `name`; anything changed (ciphertext, nonce, name, agents flag, key) throws `tampered`. */
export function open(key: Buffer, name: string, nonce: Buffer, ct: Buffer, agents?: boolean): string {
  mustKey(key);
  const bad = () => new VaultRefused('tampered', `the secret ${name} cannot be decrypted: its record was changed, or the key is not the one it was written with`);
  if (nonce.length !== NONCE_BYTES || ct.length < TAG_BYTES) throw bad();
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
    d.setAAD(additionalData(name, agents));
    d.setAuthTag(ct.subarray(ct.length - TAG_BYTES));
    return Buffer.concat([d.update(ct.subarray(0, ct.length - TAG_BYTES)), d.final()]).toString('utf8');
  } catch {
    throw bad();
  }
}

/** The name rule (`VaultName` of `@fleet/protocol`), as a refusal. */
export function mustName(name: unknown): string {
  if (typeof name !== 'string' || !VaultName.safeParse(name).success) throw new VaultRefused('bad_name', 'a name starts with a letter and has only letters, digits, _ . -, at most 64');
  return name;
}

/** What a value may not be: empty, or a Claude credential (RFC 001 §6.1 P-3). */
export function mustValue(value: unknown): string {
  if (typeof value !== 'string' || value === '') throw new VaultRefused('empty', 'a secret needs a value');
  if (value.trimStart().startsWith('sk-ant-')) throw new VaultRefused('claude_credential', 'that looks like a Claude credential, which Fleet never stores (P-3)');
  return value;
}
