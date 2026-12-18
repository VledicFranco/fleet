// Connection strings, read without echoing them: the parts this package needs (scheme, credentials, database) and a
// redactor that takes every URL and every credential of a given connection string out of a text before it is thrown,
// logged or returned. Pure. Hand-parsed, because WHATWG URL refuses MongoDB's multi-host form (h1:1,h2:2).

import { DatastoreError } from './errors.ts';

export interface StoreUrl {
  scheme: string;
  user: string;
  password: string;
  /** The URL's path without its slash, decoded; '' when it has none. */
  database: string;
}

// The user info runs to the LAST @ before the path, as the drivers read it: a raw @ in a password stays in the password.
const URL_RE = /^([a-z][a-z0-9+.-]*):\/\/(?:([^:/?#]*)(?::([^/?#]*))?@)?([^@/?#]*)(\/[^?#]*)?(\?[^#]*)?$/i;

const decode = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

/** The parts of `url`, or a DatastoreError('bad_url') whose message never repeats the URL. */
export function parseStoreUrl(url: unknown, schemes: readonly string[]): StoreUrl {
  if (typeof url !== 'string' || url.length === 0) throw new DatastoreError('bad_url', 'no connection string given');
  const m = URL_RE.exec(url.trim());
  if (!m) throw new DatastoreError('bad_url', `the connection string is not a URL (expected ${schemes.map((s) => `${s}://`).join(' or ')})`);
  const scheme = m[1].toLowerCase();
  if (!schemes.includes(scheme)) throw new DatastoreError('bad_url', `the connection string must start with ${schemes.map((s) => `${s}://`).join(' or ')}`);
  if (!m[4]) throw new DatastoreError('bad_url', 'the connection string names no host');
  return { scheme, user: decode(m[2] ?? ''), password: decode(m[3] ?? ''), database: decode((m[5] ?? '').replace(/^\//, '')) };
}

/** Credentials shorter than this are not searched for in text (a 1- or 2-letter user would blank out every word). */
export const MIN_SECRET_LENGTH = 3;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ANY_URL = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`<>]+/gi;

/**
 * A function that redacts `text`: every URL in it becomes `<scheme>://<redacted>`, and the user name and password of
 * `url` (raw and percent-encoded) become `<redacted>` wherever they appear. Safe to call with any `url`, even one that
 * does not parse.
 */
export function redactor(url: unknown): (text: string) => string {
  const secrets = new Set<string>();
  if (typeof url === 'string') {
    const m = URL_RE.exec(url.trim());
    // Credentials before the @, and the ones the drivers also take as query parameters (?user=…&password=…).
    // Read as the drivers read them: split at the first =, and + is a space.
    const params = [...new URLSearchParams((m?.[6] ?? '').slice(1))];
    const rawParams = (m?.[6] ?? '').slice(1).split('&').map((kv) => [kv.slice(0, kv.indexOf('=') < 0 ? kv.length : kv.indexOf('=')), kv.includes('=') ? kv.slice(kv.indexOf('=') + 1) : '']);
    const isCred = (k: string) => /^(user|username|password|pass|tlsCertificateKeyFilePassword|sslpassword)$/i.test(k);
    const query = [...params.filter(([k]) => isCred(k)).map(([, v]) => v), ...rawParams.filter(([k]) => isCred(decode(k))).map(([, v]) => v)];
    for (const raw of [m?.[2], m?.[3], ...query]) {
      if (!raw) continue;
      for (const s of [raw, decode(raw), encodeURIComponent(decode(raw))]) if (s.length >= MIN_SECRET_LENGTH) secrets.add(s);
    }
  }
  // Longest first, so a password that contains the user name is taken whole.
  const parts = [...secrets].sort((a, b) => b.length - a.length).map(escapeRe);
  const creds = parts.length ? new RegExp(parts.join('|'), 'g') : null;
  return (text: string) => {
    let out = String(text).replace(ANY_URL, (u) => `${u.slice(0, u.indexOf('://'))}://<redacted>`);
    if (creds) out = out.replace(creds, '<redacted>');
    return out;
  };
}

/** `e`'s message, redacted for `url`: what a store's own error may say once it leaves this package. */
export function redactError(e: unknown, url: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return redactor(url)(msg || (e instanceof Error ? e.name : 'unknown error'));
}
