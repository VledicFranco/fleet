// Pure ranking for Fleet's memory search: reciprocal rank fusion (only ranks are fused, because BM25 scores and cosine
// similarities are not comparable), cosine similarity, and a vector's bytes as SQLite stores them.

/** RRF's constant: 60, as in the original paper and in CreditComex's transcript search. */
export const RRF_K = 60;

/** Each key's fused score, `Σ 1/(k + rank)` over the lists it appears in (rank counted from 1). */
export function rrf(lists: ReadonlyArray<readonly string[]>, k = RRF_K): Map<string, number> {
  const score = new Map<string, number>();
  for (const list of lists) list.forEach((key, i) => score.set(key, (score.get(key) ?? 0) + 1 / (k + i + 1)));
  return score;
}

/** Cosine similarity of two vectors of the same length; 0 for a zero vector or a length mismatch. */
export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** A vector as the bytes of a BLOB column (little-endian float32, the platform order Fleet runs on). */
export const toBlob = (v: Float32Array): Uint8Array => new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));

/** A BLOB column back to a vector (copied, so the row's buffer can go). */
export function fromBlob(b: Uint8Array): Float32Array {
  const copy = new Uint8Array(b.byteLength);
  copy.set(b);
  return new Float32Array(copy.buffer, 0, Math.floor(copy.byteLength / 4));
}

/** The `n` best of `items` by `score`, highest first, without sorting everything (a bounded insertion list). */
export function top<T>(items: Iterable<T>, n: number, score: (t: T) => number): Array<{ item: T; score: number }> {
  const best: Array<{ item: T; score: number }> = [];
  for (const item of items) {
    const s = score(item);
    if (best.length === n && s <= best[n - 1].score) continue;
    let i = best.length;
    while (i > 0 && best[i - 1].score < s) i--;
    best.splice(i, 0, { item, score: s });
    if (best.length > n) best.pop();
  }
  return best;
}
