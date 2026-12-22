// An answer from outside read whole, up to a size (counted unpacked: a small one can unpack to gigabytes). What a plugin asks
// (plugins/reach.ts) and the forecast (time-place/open-meteo.ts) are read so.
import { TooLarge } from '@fleet/plugin-kit';

/** Throws TooLarge past `max` bytes, with the rest of it never read. */
export async function capped(res: Response, max: number): Promise<Response> {
  if (!res.body || [204, 205, 304].includes(res.status)) return new Response(null, { status: res.status, headers: res.headers });
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.byteLength;
    if (size > max) throw new TooLarge('It answers with more than Fleet reads at once');
    parts.push(part);
  }
  // The body is read and unpacked here: what said how it came packed is no longer true.
  const headers = new Headers(res.headers);
  for (const h of ['content-encoding', 'content-length', 'transfer-encoding']) headers.delete(h);
  return new Response(Buffer.concat(parts), { status: res.status, headers });
}
