// Small pure vector helpers for callers that compare or prepare embeddings themselves: cosine similarity and
// normalisation to unit length (a unit vector makes inner product equal cosine, the fastest of the three metrics).

/** The cosine of the angle between `a` and `b`, in [-1, 1]; 0 when either has no length. Throws on different sizes. */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) throw new RangeError(`vectors of different sizes (${a.length} and ${b.length})`);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

/** `v` scaled to length 1 (a new array); a zero vector comes back as zeros. */
export function normalize(v: readonly number[]): number[] {
  let n = 0;
  for (const x of v) n += x * x;
  if (n === 0) return v.map(() => 0);
  const len = Math.sqrt(n);
  return v.map((x) => x / len);
}
