// Harness library · `belief/`: how sure a harness says it is, and what that has meant. A harness never writes a number:
// it picks one of seven ordinal labels when it finishes, and a table fitted on outcomes it did not see turns each label
// into the share of facts with that label that were true. The research behind it: a model's stated confidence separates
// right from wrong at the end of a run far better than half-way (AUROC 0.85 against at most 0.60), the one system that
// grades every claim uses seven labels, and about a thousand graded examples were enough to recalibrate.

/** The seven labels, least sure first. The order is the meaning: a table of probabilities is fitted to keep it. */
export const CERTAINTY = ['ruled_out', 'very_unlikely', 'unlikely', 'open', 'likely', 'very_likely', 'established'] as const;
export type Certainty = (typeof CERTAINTY)[number];

export const isCertainty = (value: unknown): value is Certainty => typeof value === 'string' && (CERTAINTY as readonly string[]).includes(value);

/** A label's place in the order, 0 to 6. */
export const rankOf = (label: Certainty): number => CERTAINTY.indexOf(label);

/** What each label has meant: the probability that a fact carrying it is true. Monotone in the labels' order. */
export type Calibration = Readonly<Record<Certainty, number>>;

/** The table a harness starts with, before any outcome of its own has been graded. */
export const PRIOR_CALIBRATION: Calibration = {
  ruled_out: 0.03,
  very_unlikely: 0.12,
  unlikely: 0.3,
  open: 0.5,
  likely: 0.7,
  very_likely: 0.88,
  established: 0.97,
};

/** One graded fact: the label its harness gave it, and whether it turned out true. */
export interface Graded {
  label: Certainty;
  correct: boolean;
}

/**
 * A harness's table from its graded facts. Each label's share of true facts is shrunk toward the prior table by
 * `strength` imaginary observations (so three graded facts do not move a label to 0 or 1), and the seven results are
 * then made monotone by pooling adjacent labels that came out in the wrong order (isotonic regression), because a
 * table where «likely» means less than «unlikely» would turn the labels into noise.
 */
export function fitCalibration(graded: readonly Graded[], prior: Calibration = PRIOR_CALIBRATION, strength = 4): Calibration {
  const seen = CERTAINTY.map((label) => {
    const mine = graded.filter((g) => g.label === label);
    const right = mine.filter((g) => g.correct).length;
    return { weight: mine.length + strength, value: (right + strength * prior[label]) / (mine.length + strength) };
  });
  // pool adjacent violators: a block is a run of labels that share one value
  const blocks: { weight: number; value: number; size: number }[] = [];
  for (const s of seen) {
    blocks.push({ ...s, size: 1 });
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1];
      const before = blocks[blocks.length - 2];
      if (!last || !before || before.value <= last.value) break;
      const weight = before.weight + last.weight;
      blocks.splice(blocks.length - 2, 2, { weight, value: (before.value * before.weight + last.value * last.weight) / weight, size: before.size + last.size });
    }
  }
  const values = blocks.flatMap((b) => Array.from({ length: b.size }, () => b.value));
  const table = {} as Record<Certainty, number>;
  CERTAINTY.forEach((label, i) => {
    table[label] = clampProbability(values[i] ?? prior[label]);
  });
  return table;
}

/** The label whose calibrated probability is nearest to `p`: how code that computed a probability writes it as a label. */
export function labelFor(p: number, table: Calibration = PRIOR_CALIBRATION): Certainty {
  let best: Certainty = 'open';
  let gap = Number.POSITIVE_INFINITY;
  for (const label of CERTAINTY) {
    const d = Math.abs(table[label] - p);
    if (d < gap) {
      gap = d;
      best = label;
    }
  }
  return best;
}

/** A probability kept off 0 and 1, so its log-odds are finite. */
export const clampProbability = (p: number): number => Math.min(0.999, Math.max(0.001, Number.isFinite(p) ? p : 0.5));
