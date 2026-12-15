// Harness library · `capability/`: what a run spent, counted where it is spent. Every call a harness makes goes through
// the broker, which adds it here under the harness's name: calls, model calls, tokens, list-price dollars and time. The
// kernel reads the totals against the run's limits before it starts anything, so a budget is a number code compares,
// and a report can say what each harness cost and what a solved goal cost.
import type { HarnessId } from '../base/index.ts';

export interface Usage {
  calls: number;
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  usd: number;
  ms: number;
}

export const NO_USAGE: Usage = { calls: 0, modelCalls: 0, inputTokens: 0, outputTokens: 0, usd: 0, ms: 0 };

/** A count as the meter adds it: a number that is missing, not finite or negative adds nothing, so one bad report cannot turn a total into NaN and a limit into no limit. */
const counted = (n: number | undefined): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0);

export const addUsage = (a: Usage, b: Partial<Usage>): Usage => ({
  calls: a.calls + counted(b.calls),
  modelCalls: a.modelCalls + counted(b.modelCalls),
  inputTokens: a.inputTokens + counted(b.inputTokens),
  outputTokens: a.outputTokens + counted(b.outputTokens),
  usd: a.usd + counted(b.usd),
  ms: a.ms + counted(b.ms),
});

/** List prices per million tokens, by model id. */
export type Prices = Readonly<Record<string, { inputPerM: number; outputPerM: number }>>;

/**
 * What a call cost at list price. A model the table does not price (or no model id at all) is never read as free, or a
 * limit in dollars would not stop a run on it: it is priced as the dearest model of the table.
 */
export const priceOf = (prices: Prices, model: unknown, inputTokens: number, outputTokens: number): number => {
  const rows = Object.values(prices);
  const id = typeof model === 'string' ? model : '';
  // a dated or versioned id («claude-haiku-5-5-20261201», «…@v2») is its row's model; the longest row that names it wins
  const row = Object.keys(prices)
    .filter((k) => Object.hasOwn(prices, k) && id !== '' && (id === k || id.startsWith(`${k}-`) || id.startsWith(`${k}@`)))
    .sort((a, b) => b.length - a.length)[0];
  const p = (row ? prices[row] : undefined) ?? { inputPerM: Math.max(0, ...rows.map((r) => r.inputPerM)), outputPerM: Math.max(0, ...rows.map((r) => r.outputPerM)) };
  return (inputTokens * p.inputPerM + outputTokens * p.outputPerM) / 1_000_000;
};

/** What a run may spend besides its wall clock. Unset: no limit of that kind. */
export interface Limits {
  maxUsd?: number;
  maxModelCalls?: number;
  maxCalls?: number;
}

export interface Meter {
  add(harness: HarnessId, spent: Partial<Usage>): void;
  total(): Usage;
  byHarness(): Readonly<Record<HarnessId, Usage>>;
  /** The first limit the totals have reached, if any. */
  over(limits: Limits): keyof Limits | null;
}

export function meter(): Meter {
  // no prototype: a harness's name is a key here, and `constructor` must start from nothing like any other
  const by: Record<HarnessId, Usage> = Object.create(null);
  let all = NO_USAGE;
  return {
    add(harness, spent) {
      by[harness] = addUsage(by[harness] ?? NO_USAGE, spent);
      all = addUsage(all, spent);
    },
    total: () => all,
    byHarness: () => ({ ...by }),
    over(limits) {
      if (limits.maxUsd !== undefined && all.usd >= limits.maxUsd) return 'maxUsd';
      if (limits.maxModelCalls !== undefined && all.modelCalls >= limits.maxModelCalls) return 'maxModelCalls';
      if (limits.maxCalls !== undefined && all.calls >= limits.maxCalls) return 'maxCalls';
      return null;
    },
  };
}
