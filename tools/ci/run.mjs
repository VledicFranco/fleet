#!/usr/bin/env node
// Local CI in containers (docs/standards/local-ci.md): every check of tools/ci-local.sh at once, each lane in a Linux
// container of its own with the dependencies already installed, against one exact tree. It records the same verdict in
// the same place. No token reaches a container: it gets no environment of yours, and .git read-only.
//   node tools/ci/run.mjs [<ref>]        the whole of local CI on a commit (what ci-local.sh runs on Windows)
//   --worktree                           on this worktree as it is, uncommitted edits included; the verdict is the
//                                        tree's, so it holds once you commit exactly these files
//   --quick                              without the browser suite (verdict "partial", never green)
//   --only <lane|spec>                   one lane (static, unit, tools, list) or one spec (sessions), with the list of
//                                        the tests it is checked against; or the owner's journeys (journeys) or the
//                                        scripted scenarios five times (experiment), which nothing else runs;
//                                        records nothing
//   --again <commit>                     only what was red in that commit's record, on this one; records no verdict. For
//                                        stack.mjs's search of a red stack, which has the turn meanwhile
//   --shards <n>                         how many containers share the browser suite (default: by this computer's CPUs)
// Full runs of this repository take turns (turn.mjs), whichever worktree or session starts them; --quick and --only
// never wait, nor does a full run with FLEET_CI_NO_WAIT=1. A partial run (--quick, --only) yields the CPU to full runs.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Failure, git, run } from '../k8s/kube.mjs';
import { snapshot } from '../k8s/snapshot.mjs';
import { image } from './image.mjs';
import * as cpu from './load.mjs';
import { again, canRunAgain, DEAD_MS, lanes, specFiles, startedAt } from './plan.mjs';
import { afterShards, laneResults, laneScript, peakOf, redFiles, redLines, reportOf, said, toPrint, verdictOf } from './results.mjs';
import { dropOldLogs, keep, logRun, recordOf, runnerOf } from './records.mjs';
import { begin, cpuWeight, dockerTurn, lostTurn, turnName } from './turn.mjs';

const { values: o, positionals: [ref] } = parseArgs({ allowPositionals: true, options: {
  worktree: { type: 'boolean' }, quick: { type: 'boolean' }, only: { type: 'string' }, again: { type: 'string' }, shards: { type: 'string' } } });
// Never INIT_CWD: everything started under an `npm run` inherits it, and it can name another checkout.
const cwd = git(['rev-parse', '--show-toplevel'], { cwd: process.cwd() });
const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd });
const records = path.join(common, 'fleet-ci');
/** Which runner this is, for the record: taken now, as these files may be edited while it runs. */
const runner = runnerOf(fileURLToPath(new URL('..', import.meta.url)));
const nonce = crypto.randomBytes(8).toString('hex');
/** This run's name, given as its checks begin (turn.mjs begin), and the ref that keeps its commit from then on. */
let id = null;
const ref4 = () => `refs/fleet-ci/${id}`;
const running = new Set();
const TURN = turnName(common);
/** A full run takes turns and keeps Docker's CPU weight; a partial one (--quick, --only, --again) does neither (turn.mjs). */
const full = !o.quick && !o.only && !o.again;
/** The turn stack.mjs has and works under with this run: its container's id. Never this run's to end. */
const given = process.env.FLEET_CI_TURN || null;
/** This run's turn: its container's id, null without one. */
let mine = null;

/** Runs one lane in its container; its whole output goes to a log file. */
function lane(name, checks, sha, tag, logs) {
  return new Promise((resolve) => {
    const box = `${id}-${name}`;
    running.add(box);
    // --init reaps what the tests kill, or the process-cleanup tests see zombies as still alive.
    const p = spawn('docker', ['run', '--rm', '--init', '-i', '--name', box, '--shm-size=1g',
      // The tests' scratch space in memory: on disk, one lane copying a release's dependencies (1 GB) stalls the
      // others' SQLite writes for seconds when the disk flushes (ADR-011), and their timeouts fail.
      '--tmpfs', '/tmp:exec,mode=1777,size=8g', '--security-opt', 'no-new-privileges',
      // Under the turn's name, the next run to have it ends what this one leaves, if it is killed outright.
      '--label', mine ? `fleet-ci=${TURN}` : 'fleet-ci', ...cpuWeight(full || Boolean(given)),
      '--mount', `type=bind,source=${common},target=/repo.git,readonly`, tag, 'bash', '-s'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const began = Date.now();
    const out = [];
    // A red test is said at once, not when its lane ends.
    const live = redLines((line) => console.log(`  ${name}: ${line}`));
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out.push(d); live(d); });
    p.stdin.on('error', () => {});
    p.stdin.end(laneScript(sha, checks, nonce));
    p.on('error', (e) => out.push(Buffer.from(String(e))));
    p.on('close', (code) => {
      running.delete(box);
      const text = Buffer.concat(out).toString('utf8');
      fs.writeFileSync(path.join(logs, `${name}.log`), text);
      const reports = checks.map((c, i) => (c.report ? reportOf(text, i, nonce) : null));
      // A red step names its red files, so they can be run again without reading the log.
      const steps = laneResults(checks, text, code, nonce).map((s, i) => ({ ...s, files: redFiles(checks[i], s.result, reports[i]) }));
      checks.forEach((c, i) => {
        const s = steps[i];
        if (c.quiet && s.result === 'pass') return;
        console.log(`  ${s.name.slice(0, 64).padEnd(66)} ${s.result} (${s.seconds}s)`);
        for (const l of toPrint(c, s.result, said(text, i, nonce))) console.log(`      | ${l}`);
      });
      resolve({ name, seconds: Math.round((Date.now() - began) / 1000), peakMB: peakOf(text, nonce), cpu: cpu.cpuOf(text, nonce), steps, reports: checks.flatMap((c, i) => (c.report ? [{ check: c, result: steps[i].result, tally: reports[i] }] : [])) });
    });
  });
}

function cleanup() {
  if (running.size) spawnSync('docker', ['rm', '-f', ...running], { stdio: 'ignore' });
  if (id) spawnSync('git', ['update-ref', '-d', ref4()], { cwd, stdio: 'ignore' });
}
/** What a run that was killed outright left behind (Windows gives it no chance to clean up): only runs too old to be alive. */
function sweep() {
  const dead = (n) => { const t = startedAt(n); return t !== null && Date.now() - t > DEAD_MS; };
  const boxes = run('docker', ['ps', '-a', '--filter', 'label=fleet-ci', '--format', '{{.Names}}']).split('\n').filter(dead);
  if (boxes.length) spawnSync('docker', ['rm', '-f', ...boxes], { stdio: 'ignore' });
  for (const old of git(['for-each-ref', '--format=%(refname)', 'refs/fleet-ci/'], { cwd }).split('\n').filter(dead)) spawnSync('git', ['update-ref', '-d', old], { cwd, stdio: 'ignore' });
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { cleanup(); process.exit(130); });

async function main() {
  sweep();
  const snap = o.worktree ? snapshot(cwd) : null;
  const sha = snap?.sha ?? git(['rev-parse', '--verify', '-q', `${ref ?? 'HEAD'}^{commit}`], { cwd });
  const tree = git(['rev-parse', `${sha}^{tree}`], { cwd });
  const what = snap ? `this worktree${snap.dirty ? ' (with uncommitted edits)' : ''}` : `${ref ?? 'HEAD'} at ${sha.slice(0, 7)}`;
  if (!snap && sha === git(['rev-parse', 'HEAD'], { cwd }) && git(['status', '--porcelain'], { cwd })) console.log('local-ci: note: your uncommitted changes are not part of this run (--worktree includes them)');
  const { tag, tracked } = image(sha, cwd);
  const turn = dockerTurn(TURN, tag);
  /** What a red partial run says of the load it gave way to: the full runs that had the turn while it worked (turn.mjs begin). */
  let beside;
  const asked = Date.now();
  ({ mine, id, beside } = await begin(turn, `${path.basename(cwd)} (${snap?.dirty ? 'uncommitted edits' : sha.slice(0, 7)})`, { full, given, nonce, wait: process.env.FLEET_CI_NO_WAIT !== '1', say: (line) => console.log(`local-ci: ${line}`) }));
  if (mine && !given) running.add(mine);
  const t0 = Date.now();
  const waited = Math.round((t0 - asked) / 1000);
  // A snapshot is on no branch: this ref keeps git from pruning it while the containers check it out.
  git(['update-ref', ref4(), sha], { cwd });
  const timings = path.join(records, 'timings.json');
  const read = () => { try { return JSON.parse(fs.readFileSync(timings, 'utf8')); } catch { return null; } };
  const seconds = read() ?? {};
  const e2e = !o.quick;
  const specs = specFiles(tracked);
  // A spec longer than its share is cut where its source allows (plan.mjs, blocks): read as the commit has it.
  const sourceOf = (f) => { try { return run('git', ['show', `${sha}:${f}`], { cwd }); } catch { return null; } };
  let plan = lanes({ specs: specs.filter((f) => !o.only || f.endsWith(`/${o.only}.spec.ts`)), count: Number(o.shards) || Math.max(1, Math.min(8, Math.floor(os.availableParallelism() / 4))), seconds, sourceOf, e2e, only: o.only });
  if (o.only) {
    plan = new Map([...plan].filter(([n]) => n === o.only || ((n.startsWith('e2e-') || n === 'list') && specs.some((f) => f.endsWith(`/${o.only}.spec.ts`)))));
    if (!plan.size) throw new Failure(`no lane or spec is called ${o.only} (static, unit, tools, list, journeys, experiment, or a file of packages/e2e/tests)`);
  }
  let left = [];
  if (o.again) {
    const { steps: were } = recordOf(records, git(['rev-parse', `${o.again}^{tree}`], { cwd })) ?? { steps: [] };
    let checks;
    ({ checks, left } = again(were, tracked));
    if (!canRunAgain(were)) throw new Failure(left.length ? `nothing of what was red can run again alone: ${left.join(', ')}` : `${o.again} has no red run`);
    // With nothing left to run here (the red tests are not in this commit yet), it is green: a later commit has them.
    plan = new Map(checks.length ? [['again', checks]] : []);
    if (left.length) console.log(`local-ci: not run again, since nothing can run it alone: ${left.join(', ')}`);
  }
  // A folder of its own: a second run of the same tree leaves the first one's logs, a red one's above all.
  const logs = path.join(records, 'logs', `${tree.slice(0, 12)}-${nonce.slice(0, 6)}`);
  dropOldLogs(records);
  fs.mkdirSync(logs, { recursive: true });
  console.log(`local-ci: verifying ${what} (tree ${tree.slice(0, 7)}) in ${plan.size} containers`);
  // How busy the computer is: only told, here and next to a red verdict. The shards stay as many: the kernel shares the CPU
  // by container, so fewer would leave each its share and only make the run longer.
  const busy = await cpu.takenNow(), from = cpu.reading(), slower = cpu.before(busy, from.cores);
  if (slower) console.log(`local-ci: ${slower}`);
  const done = await Promise.all([...plan].map(([name, checks]) => lane(name, checks, sha, tag, logs)));
  const load = cpu.during({ from, to: cpu.reading(), lanes: done, busy });
  const lost = lostTurn(turn, mine);
  if (lost) throw new Failure(lost);
  const steps = done.flatMap((d) => d.steps);
  const reports = done.flatMap((d) => d.reports);
  // No browser test dropped or run twice: what the shards ran against what Playwright lists for this commit. Then the
  // seconds, onto the file as it is now (a runner on older code that wrote meanwhile keeps the seconds it wrote for the
  // files this one did not run), but none from a file the guard flagged. A run without the turn writes none (null): it
  // ran beside a full run, or as a partial one yielded the CPU. Of the runners at this code, only the one with the turn
  // writes.
  const { guard, next } = afterShards({ reports, old: read() ?? seconds, whole: !o.only, turn: Boolean(mine) });
  if (next) fs.writeFileSync(timings, JSON.stringify(next, null, 1));
  if (guard) {
    steps.push(guard);
    console.log(`  ${guard.name.padEnd(66)} ${guard.result}`);
  }
  const took = Math.round((Date.now() - t0) / 1000);
  const bad = steps.some((s) => s.result !== 'pass');
  // Next to a red verdict of a partial run: the load it gave way to, the full runs that had the turn meanwhile by name.
  const gaveWay = bad && await beside();
  if (gaveWay) console.log(`local-ci: ${gaveWay}`);
  if (bad) console.log(`local-ci: ${cpu.words(load, done)}`);
  /** The part of local CI this was, if not all of it or all but the browser suite: it records no verdict of the tree. */
  const part = o.only ?? (o.again && (left.length ? 'what was red and can run again' : 'what was red'));
  const verdict = part ? (bad ? 'fail' : 'pass') : verdictOf(steps, { e2e });
  const at = new Date().toISOString();
  logRun(records, { at, tree, commit: sha, what, from: path.basename(cwd), kind: o.only ? `only ${o.only}` : o.again ? 'again' : o.quick ? 'quick' : 'full', verdict, runner, waited, seconds: took, load,
    red: steps.filter((s) => s.result !== 'pass').map(({ name, result, files }) => ({ name, result, files })), lanes: Object.fromEntries(done.map((d) => [d.name, { seconds: d.seconds, peakMB: d.peakMB, cpu: d.cpu }])), logs: path.basename(logs) });
  if (part) {
    console.log(`local-ci: ${part}: ${bad ? 'fail' : 'pass'} in ${took}s (one part of local CI: nothing recorded); log in ${logs}`);
    return bad ? 1 : 0;
  }
  const main = spawnSync('git', ['rev-parse', '-q', '--verify', 'origin/main'], { cwd, encoding: 'utf8' }).stdout.trim() || 'unknown';
  const stands = keep(records, { tree, commit: sha, main, verdict, what, at, runner, node: `container ${tag}`, platform: 'linux container', seconds: took, load, steps });
  console.log(`local-ci: ${verdict} for ${what} (tree ${tree.slice(0, 7)}) in ${took}s; logs in ${logs}`);
  if (stands.at !== at) console.log(`local-ci: this tree keeps the ${stands.verdict} of its full run (${stands.at}): only another full run replaces it`);
  return verdict === 'pass' ? 0 : 1;
}
let code = 1;
try { code = await main(); } catch (e) { if (!(e instanceof Failure)) console.error(e); else console.error(`local-ci: ${e.message}`); code = 2; } finally { cleanup(); }
process.exit(code);
