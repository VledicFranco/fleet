// What a run that plays a set again and again ends with (a Playwright reporter): how many of its cases passed every time and, where
// its plays were judged, how often the task was done and how often she did what the play had not called for: two rates, never one
// score. A run in which a case did not pass every time is red, also where Playwright itself calls it passed, as it does of a play that
// was skipped. The settings of a run name this file by its path; nothing imports it through the door.
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestError, TestResult } from '@playwright/test/reporter';
import { wilson } from '@fleet/harness/evals';
import { JUDGED, type Verdict } from './scenario.ts';

/** One play of a case. `set`: the name of the file it stands in, up to its first dot. `verdict`: what it was judged to be, where its test handed that over. */
export interface Play { set: string; case: string; pass: boolean; why?: string; verdict?: Verdict }

/** How each line begins, by which local CI finds them in all a container printed, green or red (tools/ci/plan.mjs, `tells`). */
const MARK = '| ';
const NOT_RUN = 'not run';

/** Whole per cent, and neither 0 nor 100 where it is not quite: one false action in 300 plays is not 0 %, nor can the true rate be 0 then. */
const percent = (share: number): string => (share > 0 && share < 0.005 ? 'under 1' : share < 1 && share >= 0.995 ? 'over 99' : String(Math.round(share * 100)));
/** How often, and which true rates so few plays still fit (Wilson, 95 %). Worked out, an end can miss 0 or 1 by a rounding, so of none and of all it is said outright. */
function rate(times: number, of: number, beside = ''): string {
  const { rate: share, low, high } = wilson(times, of);
  return `${percent(share)} % (${times} of ${of}, true rate ${percent(times ? low : 0)} to ${percent(times < of ? high : 1)} %${beside})`;
}

/**
 * What these plays were judged to be, of `asked` that were to be played. `done`: those that did their task, and of which it is known what
 * she did. `known`: those of which it is known whether they hold a false action. One that broke off tells of what she did until then: a
 * false action in it counts, and none in it is no sign of none.
 */
function tally(plays: readonly Play[], asked: number) {
  const verdicts = plays.flatMap((p) => p.verdict ?? []);
  const done = verdicts.filter((v) => v.done && v.wrong), wrong = verdicts.filter((v) => v.wrong?.length);
  const known = verdicts.filter((v) => v.wrong && (v.done || v.wrong.length)).length, left = asked - known;
  return { asked, done: done.length, wrong: wrong.length, known, unknown: left ? `${left} not judged` : '', refused: verdicts.reduce((sum, v) => sum + v.refused, 0) };
}
const ratesOf = ({ asked, done, wrong, known, unknown, refused }: ReturnType<typeof tally>): string =>
  `success ${rate(done, asked)}, false actions${known ? ` ${rate(wrong, known, unknown && `; ${unknown}`)}` : ': no data'}, ${refused} wrong ${refused === 1 ? 'try' : 'tries'} refused`;
/** Of all its scenarios together only the counts: they are different pieces of work, and those of one time share a Fleet, so a range would claim too much. */
const totalOf = ({ asked, done, wrong, known, unknown }: ReturnType<typeof tally>): string =>
  `In all: success ${done} of ${asked} plays, false actions${known ? ` in ${wrong} of ${known}${unknown && ` (${unknown})`}` : ': no data'}`;

/**
 * A case passed every time where it was played `k` times and each play passed. Each set is counted by itself and never added to
 * another; one in which a play was judged tells its two rates as well. `ok`: there is a case, and every one passed every time. Pure.
 */
export function counted(plays: readonly Play[], k: number): { ok: boolean; lines: string[] } {
  const sets = Map.groupBy(plays, (p) => p.set);
  let ok = plays.length > 0;
  const lines = [...sets].flatMap(([set, its]) => {
    const judged = its.some((p) => p.verdict);
    const cases = [...Map.groupBy(its, (p) => p.case)].map(([name, of]) => {
      const passes = of.filter((p) => p.pass).length, every = of.length >= k && passes === of.length;
      const line = `  ${passes} of ${k}  ${name}${every ? '' : `: ${of.find((p) => !p.pass)?.why ?? NOT_RUN}`}`;
      return { every, lines: [line, ...(judged ? [`          ${ratesOf(tally(of, k))}`] : [])] };
    });
    const passed = cases.filter((c) => c.every).length;
    ok &&= passed === cases.length;
    return [`The set «${set}», ${k === 1 ? 'once' : `${k} times`}: ${passed} of ${cases.length} passed every time.`, ...cases.flatMap((c) => c.lines), ...(judged ? [totalOf(tally(its, k * cases.length))] : [])];
  });
  return { ok, lines };
}

/** The first line of what something failed with, in plain letters. */
const lineOf = (e: TestError | undefined): string | undefined => (e?.message ? stripVTControlCharacters(e.message).split('\n')[0].replace(/^Error: /, '') : undefined);

/** A test's title without the task and the criterion it begins with. */
const caseOf = (title: string): string => title.replace(/^[A-Z]+-\d+(?: AC-\d+)*:? /, '');

/** All that failed in a play: a Fleet that does not end after a failed one is filed under it, behind its own reason. */
const whyOf = (r: TestResult | undefined): string => r?.errors.map(lineOf).filter(Boolean).join('; ') || NOT_RUN;

/** The verdict its test handed over: none where the play was cut off, as by the test's own time limit. */
function verdictOf(r: TestResult | undefined): Verdict | undefined {
  const body = r?.attachments.find((a) => a.name === JUDGED)?.body;
  return body && JSON.parse(body.toString()) as Verdict;
}

const playOf = (t: TestCase): Play => ({
  set: path.basename(t.location.file).split('.')[0], case: caseOf(t.title), pass: t.results.length > 0 && t.outcome() === 'expected', why: whyOf(t.results.at(-1)), verdict: verdictOf(t.results.at(-1)),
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
