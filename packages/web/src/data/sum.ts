// Whether two things are the same, where they are too long to keep: an image's bytes, a session's last prompt. No secret rests on it: a page that is
// served by plain http inside the VPN has no `crypto.subtle`, so it is a plain sum of 53 bits.

/** Of anything as long as this, before it was read. */
export const sumBegins = (length: number): string => `${length}-`;
export function sumOf(what: Uint8Array | string): string {
  const b = typeof what === 'string' ? new TextEncoder().encode(what) : what;
  let one = 0xdeadbeef, two = 0x41c6ce57;
  for (let i = 0; i < b.length; i++) { one = Math.imul(one ^ b[i], 2654435761); two = Math.imul(two ^ b[i], 1597334677); }
  one = Math.imul(one ^ (one >>> 16), 2246822507) ^ Math.imul(two ^ (two >>> 13), 3266489909);
  two = Math.imul(two ^ (two >>> 16), 2246822507) ^ Math.imul(one ^ (one >>> 13), 3266489909);
  return sumBegins(b.length) + (4294967296 * (2097151 & two) + (one >>> 0)).toString(16).padStart(14, '0');
}
