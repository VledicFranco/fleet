// Binary terminal-output frame: [u8 kind=1][u8 idLen][id ascii][f64 seq BE][utf8 payload].
// Used node->hub and hub->browser. Works with Node Buffers and browser ArrayBuffers alike.

export const TERM_FRAME_KIND = 1;

export interface TermFrame { sessionId: string; seq: number; data: string }

const enc = new TextEncoder();
const dec = new TextDecoder();

export function encodeTermFrame(f: TermFrame): Uint8Array {
  const id = enc.encode(f.sessionId);
  if (id.length > 255) throw new Error('session id too long');
  const payload = enc.encode(f.data);
  const out = new Uint8Array(2 + id.length + 8 + payload.length);
  out[0] = TERM_FRAME_KIND;
  out[1] = id.length;
  out.set(id, 2);
  new DataView(out.buffer, out.byteOffset, out.byteLength).setFloat64(2 + id.length, f.seq, false);
  out.set(payload, 2 + id.length + 8);
  return out;
}

export function decodeTermFrame(buf: ArrayBuffer | Uint8Array): TermFrame | null {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.length < 10 || u8[0] !== TERM_FRAME_KIND) return null;
  const idLen = u8[1];
  if (u8.length < 2 + idLen + 8) return null;
  const sessionId = dec.decode(u8.subarray(2, 2 + idLen));
  const seq = new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getFloat64(2 + idLen, false);
  const data = dec.decode(u8.subarray(2 + idLen + 8));
  return { sessionId, seq, data };
}
