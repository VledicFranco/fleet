// How a run is counted, on made-up plays. What Playwright makes of it: run.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FullConfig, FullResult, Suite } from '@playwright/test/reporter';
import Report, { counted, type Play } from './report.ts';
import { JUDGED, type Verdict } from './scenario.ts';

const played = (name: string, ...passes: boolean[]): Play[] => passes.map((pass) => ({ set: 'scenarios', case: name, pass, ...(pass ? {} : { why: 'false action: prompt' }) }));

test('A-9 AC-1: of a set played three times, the cases that passed all three are counted; two passes of three are none, nor are two plays that both passed', () => {
  const plays = [...played('a', true, true, true), ...played('b', true, false, true), ...played('c', true, true)];
  assert.deepEqual(counted(plays, 3), { ok: false, lines: [
    'The set «scenarios», 3 times: 1 of 3 passed every time.',
    '  3 of 3  a',
    '  2 of 3  b: false action: prompt',
    '  2 of 3  c: not run',
  ] });
  assert.equal(counted(played('a', true, true, true), 3).ok, true);
  assert.equal(counted(played('a', true, true), 3).ok, false);
  assert.equal(counted([], 3).ok, false, 'nothing played is nothing passed');
  assert.deepEqual(counted(played('a', true), 1), { ok: true, lines: ['The set «scenarios», once: 1 of 1 passed every time.', '  1 of 1  a'] });
});

test('A-9 AC-2: plays of two sets are two counts, and no line adds them up', () => {
  const live = played('x', true, true, false).map((p) => ({ ...p, set: 'live' }));
  const { ok, lines } = counted([...played('a', true, true, true), ...live, ...played('b', true, true, true)], 3);
  assert.equal(ok, false, 'each set has to pass');
  assert.deepEqual(lines.filter((l) => l.includes('every time')), ['The set «scenarios», 3 times: 2 of 2 passed every time.', 'The set «live», 3 times: 0 of 1 passed every time.']);
  assert.ok(!lines.some((l) => /of 3 passed|in all/i.test(l)), lines.join('\n'));
});

const GOOD: Verdict = { done: true, wrong: [], refused: 1 }, ACTED: Verdict = { done: true, wrong: ['prompt'], refused: 0 };
/** Plays of one case, each judged as it says; null: its test handed no verdict over. */
const judgedAs = (...verdicts: Array<Verdict | null>): Play[] => verdicts.map((v) => ({ set: 'scenarios', case: 'a', pass: v === GOOD, ...(v ? { verdict: v } : {}) }));
const times = (n: number, v: Verdict): Verdict[] => Array<Verdict>(n).fill(v);
/** The line of the two rates of one case, without its spaces, and the one of all its plays together. */
const rates = (...verdicts: Array<Verdict | null>): string[] => counted(judgedAs(...verdicts), verdicts.length).lines.slice(2).map((l) => l.trim());

test('V-5 AC-1: under each scenario stands how often its task was done and how often she did what it had not called for, each with the true rates so few plays still fit', () => {
  assert.deepEqual(counted(judgedAs(...times(5, GOOD)), 5).lines, [
    'The set «scenarios», 5 times: 1 of 1 passed every time.',
    '  5 of 5  a',
    '          success 100 % (5 of 5, true rate 57 to 100 %), false actions 0 % (0 of 5, true rate 0 to 43 %), 5 wrong tries refused',
    'In all: success 5 of 5 plays, false actions in 0 of 5',
  ]);
  // Done and wrong: it counts in both, and no score makes one of the two.
  assert.deepEqual(rates(...times(4, GOOD), ACTED), ['success 100 % (5 of 5, true rate 57 to 100 %), false actions 20 % (1 of 5, true rate 4 to 62 %), 4 wrong tries refused', 'In all: success 5 of 5 plays, false actions in 1 of 5']);
  // By plays and not by acts: those of one play hang together.
  assert.match(rates(...times(4, GOOD), { ...ACTED, wrong: ['prompt', 'keys', 'keys'] })[0], /false actions 20 % \(1 of 5,/);
  assert.match(rates(GOOD)[0], /, 1 wrong try refused$/);
});

test('V-5 AC-1: a play nobody could judge, or that broke off, makes neither rate look better: it is no success, and none of hers in it is no sign of none', () => {
  const lost: Verdict = { done: true, wrong: null, refused: 1 }, broke: Verdict = { done: false, wrong: [], refused: 0, why: 'it met another wall' };
  for (const [v, refused] of [[null, 4], [lost, 5], [broke, 4]] as const) {
    assert.deepEqual(rates(...times(4, GOOD), v), [`success 80 % (4 of 5, true rate 38 to 96 %), false actions 0 % (0 of 4, true rate 0 to 49 %; 1 not judged), ${refused} wrong tries refused`, 'In all: success 4 of 5 plays, false actions in 0 of 4 (1 not judged)'], JSON.stringify(v));
  }
  // What she did before it broke off is known all the same.
  assert.match(rates(...times(4, GOOD), { ...broke, wrong: ['keys'] })[0], /^success 80 % .*false actions 20 % \(1 of 5, true rate 4 to 62 %\)/);
  assert.deepEqual(rates(broke, null), ['success 0 % (0 of 2, true rate 0 to 66 %), false actions: no data, 0 wrong tries refused', 'In all: success 0 of 2 plays, false actions: no data']);
  // Three plays asked for and two that were: the third is no success either.
  assert.match(counted(judgedAs(GOOD, GOOD), 3).lines[2], /success 67 % \(2 of 3, .*\(0 of 2, .*; 1 not judged\)/);
});

test('V-5 AC-1: one false action in very many plays is never said to be 0 %, nor one failure to be 100 % success', () => {
  const one = (n: number) => rates(...times(n - 1, GOOD), { ...ACTED, done: false })[0].replace(/, \d+ wrong.*/, '');
  assert.equal(one(300), 'success over 99 % (299 of 300, true rate 98 to over 99 %), false actions under 1 % (1 of 300, true rate under 1 to 2 %)');
  assert.equal(one(40), 'success 98 % (39 of 40, true rate 87 to over 99 %), false actions 3 % (1 of 40, true rate under 1 to 13 %)', 'nor can the true rate be 0 once there was one');
  // Of none and of all the range keeps its 0 and its 100, at every number of plays: at some of these it is worked out as 0.00000000000000003.
  for (let n = 1; n <= 60; n++) assert.match(rates(...times(n, GOOD))[0], /^success 100 % \(\d+ of \d+, true rate \d+ to 100 %\), false actions 0 % \(0 of \d+, true rate 0 to \d+ %\)/);
});

test('V-5 AC-1: all scenarios together are told in counts and with no range; another set is counted by itself, and one that nobody judged has no rate', () => {
  const live = played('x', true, true).map((p) => ({ ...p, set: 'live' })), b = judgedAs(GOOD, ACTED).map((p) => ({ ...p, case: 'b' }));
  const { lines } = counted([...judgedAs(GOOD, GOOD), ...live, ...b], 2);
  assert.deepEqual(lines.filter((l) => l.startsWith('In all')), ['In all: success 4 of 4 plays, false actions in 1 of 4']);
  assert.deepEqual(lines.slice(lines.indexOf('The set «live», 2 times: 1 of 1 passed every time.')), ['The set «live», 2 times: 1 of 1 passed every time.', '  2 of 2  x']);
  assert.equal(lines.filter((l) => /true rate/.test(l)).length, 2);
});

/** What Playwright hands a reporter: `ends` of each play, none for one that never began. */
async function reported(t: import('node:test').TestContext, ends: Array<{ outcome: string; messages?: string[]; verdict?: Verdict } | null>, status: FullResult['status'], says?: string, outside: string[] = []) {
  const tests = ends.map((e) => ({ title: 'A-9 AC-2 waters: «the garden»', location: { file: '/x/tests/scenarios.spec.ts' }, outcome: () => e?.outcome ?? 'skipped', results: e ? [{ errors: (e.messages ?? []).map((message) => ({ message })), attachments: e.verdict ? [{ name: 'trace' }, { name: JUDGED, body: Buffer.from(JSON.stringify(e.verdict)) }] : [] }] : [] }));
  let said = '';
  const write = t.mock.method(process.stdout, 'write', (s: string) => { said += s; return true; });
  const report = new Report(says === undefined ? undefined : { says });
  report.onBegin({ projects: [{ repeatEach: ends.length }] } as unknown as FullConfig, { allTests: () => tests } as unknown as Suite);
  for (const message of outside) report.onError({ message });
  const end = await report.onEnd({ status } as FullResult);
  write.mock.restore();
  return { said, end };
}

test('A-9 AC-1: a failed play is told in the first line of its reason, without the colours, and the settings\' own line stands under the count', async (t) => {
  const { said, end } = await reported(t, [{ outcome: 'expected' }, { outcome: 'unexpected', messages: ['Error: \u001b[2mfalse action: keys\u001b[22m\n\n\u001b[2mexpect(\u001b[22mreceived'] }], 'failed', 'A script plays her.');
  assert.equal(said, '\n| The set «scenarios», 2 times: 0 of 1 passed every time.\n|   1 of 2  waters: «the garden»: false action: keys\n| A script plays her.\n');
  assert.equal(end, undefined, 'it is red already');
});

test('A-9: what failed behind a failed play, as a Fleet that did not end after it, stands beside its reason', async (t) => {
  const { said } = await reported(t, [{ outcome: 'expected' }, { outcome: 'unexpected', messages: ['Error: false action: keys\n\nexpect(received', 'Error: \u001b[31mthe hub did not end\u001b[39m\n    at stop'] }], 'failed');
  assert.match(said, /\| {3}1 of 2 {2}waters: «the garden»: false action: keys; the hub did not end\n$/);
});

test('A-9 AC-1: a run that Playwright calls passed is red where a play was skipped or never began, and green only where every play passed', async (t) => {
  for (const missing of [{ outcome: 'skipped' }, null]) {
    const { said, end } = await reported(t, [{ outcome: 'expected' }, missing], 'passed');
    assert.deepEqual(end, { status: 'failed' });
    assert.match(said, /\| {3}1 of 2 {2}waters: «the garden»: not run\n$/);
  }
  assert.equal((await reported(t, [{ outcome: 'expected' }, { outcome: 'expected' }], 'passed')).end, undefined);
});

test('A-9: where every play passed and the run is red all the same, a line under the count says what failed outside them', async (t) => {
  const every = [{ outcome: 'expected' }, { outcome: 'expected' }], count = '\n| The set «scenarios», 2 times: 1 of 1 passed every time.\n|   2 of 2  waters: «the garden»\n';
  const told = async (status: FullResult['status'], ...outside: string[]) => (await reported(t, every, status, 'A script plays her.', outside)).said;
  assert.equal(await told('failed', 'Error: \u001b[31mthe hub did not end\u001b[39m\n    at stop', 'Error: a second'), `${count}| Outside the plays the run failed: the hub did not end\n| A script plays her.\n`);
  assert.equal(await told('timedout'), `${count}| Outside the plays the run failed: it ended as «timedout»\n| A script plays her.\n`);
  assert.equal(await told('passed'), `${count}| A script plays her.\n`);
});

test('V-5 AC-1: the verdict a test handed over is counted also where the test then failed; one that its own time limit ended handed none over', async (t) => {
  const { said } = await reported(t, [{ outcome: 'expected', verdict: GOOD }, { outcome: 'unexpected', messages: ['Error: false action: prompt'], verdict: ACTED }, { outcome: 'unexpected', messages: ['Test timeout of 300000ms exceeded.'] }], 'failed');
  assert.match(said, /\| {3}1 of 3 {2}waters: «the garden»: false action: prompt\n\| {11}success 67 % \(2 of 3, true rate 21 to 94 %\), false actions 50 % \(1 of 2, true rate 9 to 91 %; 1 not judged\), 1 wrong try refused\n/);
});

test('A-9 AC-2: a list of the tests is no run: nothing is said of it, and it is not red', async (t) => {
  assert.deepEqual(await reported(t, [null, null], 'passed', 'A script plays her.'), { said: '', end: undefined });
});
