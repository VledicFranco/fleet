// What a run that plays a set again and again ends with (a Playwright reporter): how many of its cases passed every time. A run in
// which one did not is red, also where Playwright itself calls it passed, as it does of a play that was skipped. The settings of a
// run name this file by its path; nothing imports it through the door.
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestError, TestResult } from '@playwright/test/reporter';

/** One play of a case. `set`: the name of the file it stands in, up to its first dot. */
export interface Play { set: string; case: string; pass: boolean; why?: string }

/** How each line begins, by which local CI finds them in all a container printed, green or red (tools/ci/plan.mjs, `tells`). */
const MARK = '| ';
const NOT_RUN = 'not run';

/**
 * A case passed every time where it was played `k` times and each play passed. Each set is counted by itself and never added to
 * another. `ok`: there is a case, and every one passed every time. Pure.
 */
export function counted(plays: readonly Play[], k: number): { ok: boolean; lines: string[] } {
  const sets = Map.groupBy(plays, (p) => p.set);
  let ok = plays.length > 0;
  const lines = [...sets].flatMap(([set, its]) => {
    const cases = [...Map.groupBy(its, (p) => p.case)].map(([name, of]) => {
      const passes = of.filter((p) => p.pass).length, every = of.length >= k && passes === of.length;
      return { every, line: `  ${passes} of ${k}  ${name}${every ? '' : `: ${of.find((p) => !p.pass)?.why ?? NOT_RUN}`}` };
    });
    const passed = cases.filter((c) => c.every).length;
    ok &&= passed === cases.length;
    return [`The set «${set}», ${k === 1 ? 'once' : `${k} times`}: ${passed} of ${cases.length} passed every time.`, ...cases.map((c) => c.line)];
  });
  return { ok, lines };
}

/** The first line of what something failed with, in plain letters. */
const lineOf = (e: TestError | undefined): string | undefined => (e?.message ? stripVTControlCharacters(e.message).split('\n')[0].replace(/^Error: /, '') : undefined);

/** A test's title without the task and the criterion it begins with. */
const caseOf = (title: string): string => title.replace(/^[A-Z]+-\d+(?: AC-\d+)*:? /, '');

/** All that failed in a play: a Fleet that does not end after a failed one is filed under it, behind its own reason. */
const whyOf = (r: TestResult | undefined): string => r?.errors.map(lineOf).filter(Boolean).join('; ') || NOT_RUN;

const playOf = (t: TestCase): Play => ({
  set: path.basename(t.location.file).split('.')[0], case: caseOf(t.title), pass: t.results.length > 0 && t.outcome() === 'expected', why: whyOf(t.results.at(-1)),
});

export default class Report implements Reporter {
  private suite: Suite | null = null;
  private k = 1;
  /** The first thing that failed outside every play, as a Fleet that did not end after its last one: no play tells of it. */
  private outside: string | undefined;

  /** `says`: what a run with these settings can say, and what not; it stands under the count. */
  constructor(private readonly options: { says?: string } = {}) {}

  onBegin(config: FullConfig, suite: Suite): void {
    this.suite = suite;
    this.k = config.projects[0].repeatEach; // what the command line asked for is in it
  }

  onError(error: TestError): void {
    this.outside ??= lineOf(error);
  }

  async onEnd(result: FullResult): Promise<{ status?: FullResult['status'] } | undefined> {
    const tests = this.suite?.allTests() ?? [];
    if (!tests.some((t) => t.results.length)) return undefined; // nothing was played: a list of the tests, or none was found
    const { ok, lines } = counted(tests.map(playOf), this.k), { says } = this.options;
    const outside = this.outside ?? (ok && result.status !== 'passed' ? `it ended as «${result.status}»` : undefined);
    process.stdout.write(`\n${[...lines, ...(outside ? [`Outside the plays the run failed: ${outside}`] : []), ...(says ? [says] : [])].map((l) => `${MARK}${l}`).join('\n')}\n`);
    return result.status === 'passed' && !ok ? { status: 'failed' } : undefined;
  }
}
