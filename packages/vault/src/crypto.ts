// The vault's cipher (ADR-009): AES-256-GCM with Node's crypto, a random 96-bit nonce per write and the secret's name
// as additional data, so a ciphertext copied under another name fails to open. Also what a value may not be (P-3) and
// the closed reasons the vault refuses with. No I/O.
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

/** Encrypts `value` for `name` under `key`, with a fresh random nonce. */
export function seal(key: Buffer, name: string, value: string): Sealed {
  mustKey(key);
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
  c.setAAD(Buffer.from(name, 'utf8'));
  const ct = Buffer.concat([c.update(value, 'utf8'), c.final(), c.getAuthTag()]);
  return { nonce, ct };
}

/** Decrypts what `seal` made for `name`; anything changed (ciphertext, nonce, name, key) throws `tampered`. */
export function open(key: Buffer, name: string, nonce: Buffer, ct: Buffer): string {
  mustKey(key);
  const bad = () => new VaultRefused('tampered', `the secret ${name} cannot be decrypted: its record was changed, or the key is not the one it was written with`);
  if (nonce.length !== NONCE_BYTES || ct.length < TAG_BYTES) throw bad();
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
    d.setAAD(Buffer.from(name, 'utf8'));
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
