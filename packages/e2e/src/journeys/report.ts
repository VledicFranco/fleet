// What a run of the journeys ends with (a Playwright reporter): what each took, in lines that begin with one mark, by which local
// CI finds them in all a container printed (tools/ci/run.mjs).
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { JOURNEYS } from './journeys.ts';
import { report, type Walk } from './rules.ts';

/** The attachment in which a test hands its journey over. */
export const WALKED = 'walked';
const MARK = '| ';

export default class Report implements Reporter {
  private readonly walks = new Map<number, Walk>();

  onTestEnd(_: TestCase, { attachments }: TestResult): void {
    const body = attachments.find((a) => a.name === WALKED)?.body;
    if (!body) return;
    const { n, walk } = JSON.parse(body.toString()) as { n: number; walk: Walk };
    this.walks.set(n, walk);
  }

  onEnd(_: FullResult): void {
    if (!this.walks.size) return;
    const lines = report(JOURNEYS.flatMap((j) => (this.walks.has(j.n) ? [{ ...j, walk: this.walks.get(j.n)! }] : [])));
    for (const j of JOURNEYS) if (!this.walks.has(j.n)) lines.push(`${String(j.n).padStart(2)} «${j.says}»: ${j.waits ? `not walked, its result cannot be reached yet: ${j.waits}` : 'no numbers from this run'}`);
    process.stdout.write(`\n${lines.map((l) => `${MARK}${l}`).join('\n')}\n`);
  }
}
