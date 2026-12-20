// Standard Webhooks' symmetric signature (ADR-020 §7, https://www.standardwebhooks.com), pure: the secret as it is written
// down, and whether a request was signed with it a moment ago. HMAC-SHA256 over `id.timestamp.` and the exact body.
import crypto from 'node:crypto';
import { EVENT_LIMITS } from '@fleet/protocol';

/** How far a request's timestamp may be from the hub's clock, either way. */
export const TOLERANCE_MS = 5 * 60_000;
const MIN_KEY = 24;
const MAX_KEY = 64;

/** The key in a secret (`whsec_` and the base64 of 24 to 64 bytes), or null when it is not one. */
export function keyOf(secret: string): Buffer | null {
  const m = /^whsec_([A-Za-z0-9+/]+={0,2})$/.exec(secret.trim());
  const key = m ? Buffer.from(m[1], 'base64') : null;
  return key && key.length >= MIN_KEY && key.length <= MAX_KEY ? key : null;
}

export const sign = (key: Buffer, id: string, timestamp: string, body: Buffer): string =>
  crypto.createHmac('sha256', key).update(`${id}.${timestamp}.`).update(body).digest('base64');

/** The three headers, as they came. */
export interface SignedHeaders { id: string; timestamp: string; signature: string }

/**
 * Why a request is not accepted, in words for the owner (its sender is told nothing), or null when it is. The signature is
 * computed whatever else is wrong, so every refusal takes the same work.
 */
export function refusal(key: Buffer, h: SignedHeaders, body: Buffer, now: number): string | null {
  const want = Buffer.from(sign(key, h.id, h.timestamp, body));
  // A space parts the signatures, so a sender can sign with the old secret and the new one while it changes.
  const signed = h.signature.split(' ').map((s) => {
    const got = Buffer.from(s.startsWith('v1,') ? s.slice(3) : '');
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  }).includes(true);
  // A full stop parts the signed text: an id that holds one could be cut elsewhere.
  if (!/^[^\s.]+$/.test(h.id) || h.id.length > EVENT_LIMITS.key) return 'its webhook-id is missing, too long, or holds a full stop or a space';
  if (!/^\d{1,12}$/.test(h.timestamp)) return 'its webhook-timestamp is not a time in whole seconds';
  if (!signed) return 'its signature is not the one this secret makes';
  if (Math.abs(now - Number(h.timestamp) * 1000) > TOLERANCE_MS) return 'it was signed more than 5 minutes from this hub\'s clock';
  return null;
}
