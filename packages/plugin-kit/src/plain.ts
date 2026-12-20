// Other people's words made safe to show as one piece of plain text (no control characters, nothing that reverses or
// hides text on screen, spaces collapsed, cut to a length), and kept out of what must hold none (a tool's facts).
import { createHash } from 'node:crypto';

// Controls (tab and newline aside), zero-width marks, the bidirectional overrides and isolates, the invisible fillers,
// tag characters, and every variation selector but the one that makes an emoji of a character (U+FE0F).
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0e\ufeff\uffa0\ufff9-\ufffb]|[\u{e0000}-\u{e0fff}]/gu;

/**
 * `text` as plain text with a `.length` of at most `max`, counted as a card's limits count it (an ellipsis marks a cut).
 * `lines`: keep line breaks.
 */
export function plain(text: unknown, max: number, lines = false): string {
  const s = String(text ?? '').replace(/\r\n?/g, '\n').replace(HIDDEN, '').toWellFormed();
  const one = lines ? s.replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : s.replace(/\s+/g, ' ').trim();
  return one.length <= max ? one : `${one.slice(0, Math.max(0, max - 1)).replace(/[\ud800-\udbff]$/, '').trimEnd()}…`;
}

/** A short id, the same for the same text and saying nothing of it: for anything whose own id another person can choose. */
export const ref = (text: string): string => createHash('sha256').update(text).digest('base64url').slice(0, 16);

const TOKEN = /^[\w.:+-]{1,64}$/;
/** Where `v` is not facts alone (a string or a key that is not one token), or null when it is. */
export function notFacts(v: unknown, at = 'facts'): string | null {
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return null;
  if (typeof v === 'string') return TOKEN.test(v) ? null : at;
  if (typeof v !== 'object') return at;
  for (const [k, x] of Object.entries(v)) {
    if (!TOKEN.test(k)) return `${at}: a key`;
    const bad = notFacts(x, `${at}.${k}`);
    if (bad) return bad;
  }
  return null;
}
