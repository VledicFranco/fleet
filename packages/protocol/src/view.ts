// A session's browser, watched and taken over (W-2, ADR-040), zod-free: the binary picture frame
// [u8 kind=2][u8 idLen][id ascii][f64 seq BE][u16 width BE][u16 height BE][jpeg], sent node->hub and hub->page only
// while somebody watches, and what the owner's hand does in the picture. A receiver that does not know the kind drops
// the frame (decodeTermFrame answers null for it), so an older peer is never broken by one.

export const VIEW_FRAME_KIND = 2;
/** The largest picture a node sends and a hub passes on: a 1280x800 JPEG is some 100 kB; anything near this is no screen. */
export const VIEW_FRAME_MAX = 1024 * 1024;

/** One picture of the tab in front. `seq` rises by one per picture of a watch; `width` and `height` are the page's own, in CSS pixels. */
export interface ViewFrame { sessionId: string; seq: number; width: number; height: number; jpeg: Uint8Array }

const enc = new TextEncoder();
const dec = new TextDecoder();

export function encodeViewFrame(f: ViewFrame): Uint8Array {
  const id = enc.encode(f.sessionId);
  if (id.length > 255) throw new Error('session id too long');
  const out = new Uint8Array(2 + id.length + 12 + f.jpeg.length);
  out[0] = VIEW_FRAME_KIND;
  out[1] = id.length;
  out.set(id, 2);
  const v = new DataView(out.buffer, out.byteOffset, out.byteLength);
  v.setFloat64(2 + id.length, f.seq, false);
  v.setUint16(2 + id.length + 8, Math.min(65535, Math.max(0, Math.round(f.width))), false);
  v.setUint16(2 + id.length + 10, Math.min(65535, Math.max(0, Math.round(f.height))), false);
  out.set(f.jpeg, 2 + id.length + 12);
  return out;
}

/** Null for anything that is no picture frame, a terminal frame included. The picture is a view of `buf`, not a copy. */
export function decodeViewFrame(buf: ArrayBuffer | Uint8Array): ViewFrame | null {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.length < 14 || u8[0] !== VIEW_FRAME_KIND) return null;
  const idLen = u8[1];
  if (u8.length < 2 + idLen + 12) return null;
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  return {
    sessionId: dec.decode(u8.subarray(2, 2 + idLen)),
    seq: v.getFloat64(2 + idLen, false),
    width: v.getUint16(2 + idLen + 8, false),
    height: v.getUint16(2 + idLen + 10, false),
    jpeg: u8.subarray(2 + idLen + 12),
  };
}

/** The session a binary frame of either kind is about, without reading the rest; null when it is no frame. */
export function frameSession(buf: ArrayBuffer | Uint8Array): string | null {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.length < 2 || u8.length < 2 + u8[1]) return null;
  return dec.decode(u8.subarray(2, 2 + u8[1]));
}

/**
 * What the owner's hand does in the picture while they hold the browser. `x` and `y` are a place in the page as a
 * share of its width and height (0 to 1), so a picture drawn at any size points at the same spot. `key` is a key's name
 * as the browser's KeyboardEvent.key says it (`Enter`, `a`, `ArrowLeft`); `text` is what a phone's keyboard or a paste
 * gives whole. `go` moves the tab in front through its history, or loads it again.
 */
export type ViewInput =
  | { k: 'move' | 'down' | 'up'; x: number; y: number; button?: 0 | 1 | 2 }
  | { k: 'wheel'; x: number; y: number; dx: number; dy: number }
  | { k: 'key'; down: boolean; key: string }
  | { k: 'text'; text: string }
  | { k: 'go'; to: 'back' | 'forward' | 'reload' };

/**
 * The keys among `down` that are the key named `key`: that name, and for a single character the same one in the other
 * case. A letter comes up as `a` where it went down as `A` (Shift let go first), and is one key: the page and the node
 * both let go of it under the name it went down with.
 */
export function sameKey(down: Iterable<string>, key: string): string[] {
  const one = (k: string): boolean => [...k].length === 1;
  return [...down].filter((k) => k === key || (one(k) && one(key) && k.toLowerCase() === key.toLowerCase()));
}

/** The longest text one `text` input carries, and the longest name of a key. */
export const VIEW_TEXT_MAX = 4000;
export const VIEW_KEY_MAX = 32;

/** How long the owner's hold lasts without a move of theirs, after which the session's browser is its own again (ms). */
export const VIEW_HOLD_IDLE_MS = 180_000;

/**
 * The name of a site as the map shows it: the host of an http(s) address, lower case, without `www.`, and only when
 * it is made of a host's own characters (letters, digits, dots and hyphens, 253 at most). Anything else is null: a
 * blank tab, a file, a `data:` page, or a host that is no host. A page's title and path are never part of it.
 */
export function siteOf(url: string): string | null {
  const m = /^https?:\/\/(?:[^/?#@]*@)?(\[[0-9a-f:.]+\]|[^/?#:]+)(?::\d+)?(?:[/?#]|$)/i.exec(url);
  if (!m) return null;
  const host = m[1].toLowerCase().replace(/^www\./, '');
  return host.length <= 253 && /^(\[[0-9a-f:.]+\]|[a-z0-9]([a-z0-9.-]*[a-z0-9])?)$/.test(host) ? host : null;
}
