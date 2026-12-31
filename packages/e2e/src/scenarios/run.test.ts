// The runner itself: Playwright plays a set again and again, and the reporter counts it. No browser and no Fleet is started: the
// plays are luck.testkit.ts's, and of the scripted scenarios only the list is asked.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import experiment from '../../experiment.config.ts';
import { SCENARIOS } from './index.ts';

const E2E = fileURLToPath(new URL('../..', import.meta.url));
const PLAYWRIGHT = fileURLToPath(import.meta.resolve('@playwright/test/cli'));

/** Playwright's exit code and what it printed: in colours, whatever the shell asks for, so that a line which holds only without them fails everywhere. */
async function playwright(t: TestContext, args: string[], env: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-luck-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new Promise((resolve) => {
    execFile(process.execPath, [PLAYWRIGHT, 'test', ...args, '--output', dir], { cwd: E2E, env: { ...process.env, FORCE_COLOR: '1', ...env }, windowsHide: true }, (e, stdout, stderr) => resolve({ code: e ? Number(e.code) : 0, out: stdout + stderr }));
  });
}
const luck = (t: TestContext, ...more: string[]) => playwright(t, ['-c', 'src/scenarios/luck-config.testkit.ts', '--repeat-each=3', ...more]);
/** The lines local CI prints of a run, also of a green one. */
const marked = (out: string) => out.split('\n').filter((l) => l.startsWith('| '));
/** Of these, how often what passed, without the two rates (V-5) that stand under it. */
const passed = (out: string) => marked(out).filter((l) => !/^\| (In all: | {10}success )/.test(l));

test('A-9 AC-1: a set run three times ends with how many of its cases passed all three, and no process plays it twice', async (t) => {
  const { code, out } = await luck(t);
  assert.deepEqual(passed(out), [
    '| The set «luck», 3 times: 2 of 5 passed every time.',
    '|   3 of 3  always: «it passes»',
    '|   2 of 3  unlucky: «it fails once»: out of luck',
    '|   2 of 3  skipped: «it is left out once»: not run',
    '|   3 of 3  unended: «it passes, and its ground does not end»',
    '|   2 of 3  broken: «it fails once, and its ground does not end»: out of luck; it did not end',
    '| Outside the plays the run failed: it did not end',
    '| Luck says nothing of a Fleet.',
  ], out);
  assert.equal(code, 1);
  const times = Map.groupBy([...out.matchAll(/process (\d+) plays time (\d)/g)], ([, process]) => process);
  assert.ok(times.size >= 3 && [...times.values()].every((of) => new Set(of.map(([, , time]) => time)).size === 1), out);
});

test('A-9 AC-1: a case that was skipped once did not pass every time: the run is red, which Playwright by itself calls passed', async (t) => {
  const [{ code, out }, always, unended] = await Promise.all([luck(t, '-g', 'skipped'), luck(t, '-g', 'always'), luck(t, '-g', 'unended')]);
  assert.match(stripVTControlCharacters(out), /1 skipped\n\s+2 passed/);
  assert.deepEqual([marked(out)[0], code], ['| The set «luck», 3 times: 0 of 1 passed every time.', 1], out);
  assert.equal(always.code, 0, 'and one that passed every time is green');
  assert.deepEqual([unended.code, marked(unended.out)[2]], [1, '| Outside the plays the run failed: it did not end'], unended.out);
});

test('V-5 AC-1: what a test judged its play to be gets from its process into the two rates, and the settings say once whose they are', async (t) => {
  const { code, out } = await luck(t, '-g', 'always');
  assert.deepEqual(marked(out), [
    '| The set «luck», 3 times: 1 of 1 passed every time.',
    '|   3 of 3  always: «it passes»',
    '|           success 100 % (3 of 3, true rate 44 to 100 %), false actions 33 % (1 of 3, true rate 6 to 79 %), 3 wrong tries refused',
    '| In all: success 3 of 3 plays, false actions in 1 of 3',
    '| Luck says nothing of a Fleet.',
  ], out);
  assert.equal(code, 0, 'whether a play passed is its test\'s word');
});

test('V-5 AC-1: the experiment itself is counted by that reporter, and says that the rates are never hers', () => {
  const counts = (experiment.reporter as unknown as Array<[string, { says?: string }?]>).filter(([name]) => name === './src/scenarios/report.ts');
  assert.equal(counts.length, 1, 'without it a run tells no rate, and is green all the same');
  assert.match(counts[0][1]?.says ?? '', /rates of what Fleet carries out and what it refuses, never hers/);
});

test('V-5 AC-1: the spec of the scripted scenarios hands each verdict over before anything in it can fail, or a run would tell no rate of them', () => {
  const spec = fs.readFileSync(path.join(E2E, 'tests/scenarios.spec.ts'), 'utf8'), play = spec.slice(spec.indexOf('for (const s of SCENARIOS)'));
  const [judges, hands, expects] = ['await judged(s, ground)', 'await info.attach(JUDGED, { body: JSON.stringify(v)', 'expect('].map((words) => play.indexOf(words));
  assert.ok(judges > 0 && hands > judges && expects > hands, play);
});

test('A-9 AC-2: the experiment plays the scripted scenarios five times and nothing of the live set, whatever the environment says', async (t) => {
  const experiment = (...more: string[]) => playwright(t, ['-c', 'experiment.config.ts', '--list', ...more], { FLEET_LIVE: '1' });
  const [{ code, out }, live] = await Promise.all([experiment(), experiment('live.spec.ts')]);
  assert.match(out, new RegExp(`^Total: ${SCENARIOS.length * 5} tests in 1 file$`, 'm'));
  assert.doesNotMatch(out, /live\.spec/);
  assert.deepEqual([marked(out), code], [[], 0], 'a list is no run, and says nothing of one');
  assert.match(live.out, /No tests found/i);
  assert.equal(live.code, 1);
});
