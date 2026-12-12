// Which pictures Fleet keeps and sends to Gemini (ADR-005): PNG, JPEG, WebP and GIF, judged by their bytes, never by a
// name or a claimed type. One rule for the hub's media store and the supervisor's studio tools, so they cannot drift.

/** The picture types Fleet accepts, with the file extension each is saved under. */
export const PICTURE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' } as const;
export type PictureType = keyof typeof PICTURE_TYPES;

const ascii = (b: Uint8Array, from: number, to: number): string => String.fromCharCode(...b.subarray(from, to));

/** The picture type these bytes really are (by their signature), or null when they are not one Fleet keeps. */
export function pictureType(b: Uint8Array): PictureType | null {
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && /^GIF8[79]a$/.test(ascii(b, 0, 6))) return 'image/gif';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
