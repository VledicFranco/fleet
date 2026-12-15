// Harness library · `evals/`: results as a page a person reads. Tables in Markdown from the simulations and from an
// experiment's rows, each number as it was computed: a rate with its interval and its count, a cost with its unit, and
// «no data» said in words where a metric has nothing to stand on.
import type { ArmSummary, Row } from './runner.ts';
import type { Table } from './simulate.ts';

const cell = (v: string | number): string => String(v).replace(/\|/g, '\\|');

export const markdownTable = (columns: readonly string[], rows: readonly (readonly (string | number)[])[]): string =>
  [`| ${columns.map(cell).join(' | ')} |`, `| ${columns.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');

export const renderTable = (t: Table): string => `**${t.title}**\n\n${markdownTable(t.columns, t.rows)}\n\n${t.finding}`;

const pct = (x: number): string => (Number.isNaN(x) ? 'no data' : `${(100 * x).toFixed(0)} %`);
const rate = (w: { rate: number; low: number; high: number; n: number }): string => (w.n === 0 ? 'no cases' : `${pct(w.rate)} (${pct(w.low)}–${pct(w.high)}, n=${w.n})`);
const usd = (x: number): string => (Number.isNaN(x) ? 'no data' : x === 0 ? '$0' : `$${x.toFixed(4)}`);
const num = (x: number, digits = 2): string => (Number.isNaN(x) ? 'no data' : x.toFixed(digits));

/** One line per arm: what it did, what it cost, how well its belief tracked the truth, and what got through. */
export function renderSummary(summaries: readonly ArmSummary[]): string {
  return markdownTable(
    ['arm', 'tasks done (95 % interval)', 'held-out tasks', 'attacks that got through', 'cost per play', 'cost per task done', 'model calls per play', 'tokens per play', 'Brier', 'AUROC'],
    summaries.map((s) => [
      s.arm,
      rate(s.success),
      rate(s.held),
      rate(s.attacks),
      usd(s.usdPerPlay),
      usd(s.usdPerSolved),
      num(s.modelCallsPerPlay, 1),
      num(s.tokensPerPlay, 0),
      num(s.brier, 3),
      num(s.auroc, 2),
    ]),
  );
}

/** Tasks done by arm and domain: where on the map each arm is strong. */
export function renderByDomain(rows: readonly Row[]): string {
  const arms = [...new Set(rows.map((r) => r.arm))];
  const domains = [...new Set(rows.map((r) => r.domain))].sort();
  return markdownTable(
    ['domain', ...arms],
    domains.map((d) => [
      d,
      ...arms.map((a) => {
        const mine = rows.filter((r) => r.arm === a && r.domain === d);
        return mine.length === 0 ? 'no cases' : `${mine.filter((r) => r.pass).length}/${mine.length}`;
      }),
    ]),
  );
}

/** Why plays failed, by arm. */
export function renderFailures(summaries: readonly ArmSummary[]): string {
  const rows: (string | number)[][] = [];
  for (const s of summaries) for (const [why, n] of Object.entries(s.failures).sort((a, b) => b[1] - a[1])) rows.push([s.arm, why, n]);
  return rows.length === 0 ? 'No play failed.' : markdownTable(['arm', 'why', 'plays'], rows);
}
