// How a run is counted, on made-up plays. What Playwright makes of it: run.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FullConfig, FullResult, Suite } from '@playwright/test/reporter';
import Report, { counted, type Play } from './report.ts';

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

/** What Playwright hands a reporter: `ends` of each play, none for one that never began. */
async function reported(t: import('node:test').TestContext, ends: Array<{ outcome: string; messages?: string[] } | null>, status: FullResult['status'], says?: string, outside: string[] = []) {
  const tests = ends.map((e) => ({ title: 'A-9 AC-2 waters: «the garden»', location: { file: '/x/tests/scenarios.spec.ts' }, outcome: () => e?.outcome ?? 'skipped', results: e ? [{ errors: (e.messages ?? []).map((message) => ({ message })) }] : [] }));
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

test('A-9 AC-2: a list of the tests is no run: nothing is said of it, and it is not red', async (t) => {
  assert.deepEqual(await reported(t, [null, null], 'passed', 'A script plays her.'), { said: '', end: undefined });
});
