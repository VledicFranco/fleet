// Reciprocal rank fusion (Cormack, Clarke and Büttcher, 2009): several ranked lists of ids become one, each id scoring
// the sum of 1 / (k + rank) over the lists it is in (rank from 1). Pure; hybridSearch fuses full-text and vector ranks
// with it.

export interface Fused {
  id: string;
  score: number;
  /** The id's 1-based rank in each list, by list index; absent where the list does not hold it. */
  ranks: Array<number | undefined>;
}

/** The ids of `lists` (each best first), fused, best first; ties keep the order of first appearance. `k` defaults to 60. */
export function reciprocalRankFusion(lists: ReadonlyArray<readonly string[]>, k = 60): Fused[] {
  if (!(Number.isFinite(k) && k >= 0)) throw new RangeError('k is a number from 0 up');
  const byId = new Map<string, Fused & { first: number }>();
  let order = 0;
  lists.forEach((list, li) => {
    const seen = new Set<string>();
    list.forEach((id, i) => {
      if (seen.has(id)) return; // an id counts once per list, at its best rank
      seen.add(id);
      let f = byId.get(id);
      if (!f) { f = { id, score: 0, ranks: lists.map(() => undefined), first: order++ }; byId.set(id, f); }
      f.ranks[li] = i + 1;
      f.score += 1 / (k + i + 1);
    });
  });
  return [...byId.values()]
    .sort((a, b) => b.score - a.score || a.first - b.first)
    .map(({ id, score, ranks }) => ({ id, score, ranks }));
}
