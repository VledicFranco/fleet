#!/usr/bin/env node
// One full run for several finished branches (docs/standards/local-ci.md, «One full run for a stack»), so main's checks
// run once for all of them, not once for each. It never pushes: it ends with the push to make, or with what is red.
//   node tools/ci/stack.mjs <branch>[=<message file>]...   up to five, in the order they go on main
//   node tools/ci/stack.mjs --search <commit>              after a red one: which branch brought the red (run.mjs --again)
// Each branch goes on top of origin/main as one commit, so `git revert` can take the push back and the owner reads one
// line per branch: the branch's own message when it has one commit, else the text in <message file>. A branch counts as
// finished when its files have a green `ci:quick`; whoever stacks it vouches for its review.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Failure, git, run } from '../k8s/kube.mjs';
import { image } from './image.mjs';
import { canRunAgain, DEAD_MS, leftOut } from './plan.mjs';
import { logRun, recordOf, redBefore, redOf, RUNNER, runnerOf } from './records.mjs';
import { dockerTurn, takeTurn, turnName } from './turn.mjs';

/** More would start more containers at once than a full run does, when a red one is searched. */
const MOST = 5;
const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null'];
const short = (sha) => sha.slice(0, 7);

/**
 * Which commit of a stack brought the red, from whether each prefix is red (`reds`: main alone, main and the first
 * commit, and so on): `at` its place in the stack, from 1; 0 when main is red without any; null, with `why`, when the
 * answers name nobody. Prefixes, not each commit alone: two that are red only together show at the second.
 */
export function guilty(reds) {
  if (reds[0]) return { at: 0 };
  const at = reds.indexOf(true);
  if (at < 0) return { at: null, why: 'it is red on none of them this time' };
  if (reds.slice(at).includes(false)) return { at: null, why: 'it is red on some and green again with more on top' };
  return { at };
}

/** The clone, seen from `cwd`: where its records are, and how to have its turn. */
function clone(cwd, say) {
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd });
  const tree = (sha) => git(['rev-parse', `${sha}^{tree}`], { cwd });
  const dir = path.join(common, 'fleet-ci');
  return { dir, tree, record: (sha) => recordOf(dir, tree(sha)),
    /** Does `work` with the turn of a full run, whose container `sha`'s image starts, and gives the turn back. */
    async withTurn(sha, what, work) {
      const turn = dockerTurn(turnName(common), image(sha, cwd).tag);
      const mine = await takeTurn(turn, what, { say });
      // The runner works under this turn. One from before FLEET_CI_TURN does not know it: told not to wait, it runs on.
      try { return await work({ FLEET_CI_TURN: mine, FLEET_CI_NO_WAIT: '1' }); } finally { turn.remove(mine); }
    } };
}

/** Runs a runner (run.mjs) of its own process; `show` its output as it comes, else keep it. */
const ci = (script, args, { cwd, env = {}, show = true }) => new Promise((resolve, reject) => {
  const p = spawn(process.execPath, [script, ...args], { cwd, env: { ...process.env, ...env }, stdio: ['ignore', show ? 'inherit' : 'pipe', show ? 'inherit' : 'pipe'], windowsHide: true });
  let out = '';
  for (const s of [p.stdout, p.stderr]) s?.on('data', (d) => { out += d; });
  p.on('error', reject);
  p.on('close', (code) => resolve({ code, out }));
});

/**
 * Brings origin/main up to date and returns its commit. Another session of this clone that fetches in the same moment
 * makes git refuse («cannot lock ref»), so it tries again for ten seconds: a stack may have waited hours by now. No
 * longer: it may have the turn, and an origin that does not answer takes its time at each try.
 */
async function fetched(cwd) {
  for (const began = Date.now(); ;) {
    try {
      git(['fetch', '-q', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main'], { cwd });
      return git(['rev-parse', 'origin/main'], { cwd });
    } catch (e) { if (Date.now() - began > 10_000) throw e; }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** A stack older than this is dead: it waits at most two hours for its turn, and its run is dead after DEAD_MS. */
const STACK_MS = 2 * DEAD_MS;
/**
 * Removes what a stack killed outright left: its worktree, a whole checkout. Only those git lists for this clone, by the
 * time in their folder's name, each by its own path and never with a prune (ADR-014). One git refuses stays.
 */
function sweep(cwd) {
  for (const l of git(['worktree', 'list', '--porcelain'], { cwd }).split('\n')) {
    const [, wt, at] = /^worktree (.*[\\/]fleet-ci-stack-([0-9a-z]+)-[^\\/]+[\\/]stack)$/.exec(l) ?? [];
    if (!wt || !(Date.now() - parseInt(at, 36) > STACK_MS)) continue;
    if (spawnSync('git', ['worktree', 'remove', '--force', wt], { cwd, stdio: 'ignore' }).status !== 0) continue;
    try { fs.rmSync(path.dirname(wt), { recursive: true, force: true, maxRetries: 5 }); } catch { /* something has it open: a folder with next to nothing in it */ }
  }
}

/** The branches as asked, each with its commit and the message main gets; throws with everything that is missing. */
function wanted(names, cwd, record) {
  const missing = [];
  const found = names.map((arg) => {
    const [name, file] = arg.split(/=(.*)/s);
    const at = spawnSync('git', ['rev-parse', '--verify', '-q', `${name}^{commit}`], { cwd, encoding: 'utf8' }).stdout.trim();
    if (!at) { missing.push(`${name}: no such branch`); return null; }
    const rec = record(at);
    if (rec?.verdict !== 'pass' && rec?.verdict !== 'partial') missing.push(`${name}: ${rec ? `its last run was red (${rec.at}): fix that first` : `its files have no run: node tools/ci/run.mjs ${name} --quick`}`);
    const own = git(['rev-list', '--no-merges', `origin/main..${at}`], { cwd }).split('\n').filter(Boolean);
    let message = null;
    if (file) {
      try { message = fs.readFileSync(path.resolve(cwd, file), 'utf8').trim(); } catch { /* said below */ }
      if (!message) missing.push(`${name}: there is no message in ${file}`);
    }
    // None of its own (all in main already, or merges alone): it most likely adds nothing, and build says so.
    else if (own.length < 2) message = git(['log', '-1', '--format=%B', own[0] ?? at], { cwd });
    else missing.push(`${name}: ${own.length} commits become one, so write its message (the first line says what changes for the owner): ${name}=<file>`);
    return { name, at, message };
  });
  if (missing.length) throw new Failure(`nothing was stacked:\n${missing.map((m) => `  ${m}`).join('\n')}`);
  return found;
}

/**
 * Puts each branch on top of `base` as one commit, in the worktree `wt`. One that conflicts, or adds nothing to those
 * before it, is left out and said. Returns the tip and the commits on it.
 */
function build(wt, base, branches, say) {
  const at = (...args) => spawnSync('git', [...NO_HOOKS, ...args], { cwd: wt, encoding: 'utf8' });
  const must = (...args) => { const r = at(...args); if (r.status !== 0) throw new Failure(`git ${args[0]} failed: ${r.stderr.trim()}`); return r.stdout.trim(); };
  must('checkout', '-q', '-f', '--detach', base);
  const on = [];
  for (const b of branches) {
    if (at('merge', '--squash', '-q', b.at).status !== 0) {
      const files = must('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
      must('reset', '-q', '--hard');
      say(`left out ${b.name}: it conflicts with ${on.length ? `main or ${on.map((x) => x.name).join(', ')}` : 'main'}${files.length ? ` in ${files.join(', ')}` : ''}`);
    } else if (at('diff', '--cached', '--quiet').status === 0) say(`left out ${b.name}: main${on.length ? ' and the branches before it have' : ' has'} all it changes`);
    else {
      const r = spawnSync('git', [...NO_HOOKS, 'commit', '-q', '-F', '-'], { cwd: wt, input: b.message, encoding: 'utf8' });
      if (r.status !== 0) throw new Failure(`could not commit ${b.name}: ${r.stderr.trim()}`);
      on.push({ ...b, sha: must('rev-parse', 'HEAD') });
    }
  }
  return { tip: must('rev-parse', 'HEAD'), on };
}

/** Stacks the branches, runs everything once and says what to push. 0 when the stack is green, 1 when it is not, 2 when nothing was verified. */
export async function stack(names, { cwd, say }) {
  if (names.length > MOST) throw new Failure(`at most ${MOST} branches in one stack`);
  const { dir, record, tree, withTurn } = clone(cwd, say);
  sweep(cwd);
  let base = await fetched(cwd);
  const branches = wanted(names, cwd, record);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `fleet-ci-stack-${Date.now().toString(36)}-`));
  const wt = path.join(tmp, 'stack');
  const drop = () => { spawnSync('git', ['worktree', 'remove', '--force', wt], { cwd, stdio: 'ignore' }); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { drop(); process.exit(130); });
  try {
    git([...NO_HOOKS, 'worktree', 'add', '-q', '--detach', wt, base], { cwd });
    /** main's tools, whose runner judges the stack: one that a branch of it changes would judge itself. */
    const tools = () => {
      const at = path.join(tmp, short(base));
      if (!fs.existsSync(at)) {
        fs.mkdirSync(at);
        run('git', ['archive', '--format=tar', '-o', path.join(tmp, 'tools.tar'), base, '--', 'tools'], { cwd });
        run('tar', ['-xf', '../tools.tar'], { cwd: at });
      }
      return path.join(at, 'tools');
    };
    const runner = () => path.join(tools(), 'ci', 'run.mjs');
    const nothing = () => { say('nothing was verified (the lines above say why): run the same command again'); return 2; };
    let built = build(wt, base, branches, say);
    const listed = () => built.on.map((b) => `  ${short(b.sha)} ${b.name}: ${b.message.split('\n')[0]}`).join('\n');
    if (!built.on.length) { say('nothing is left to stack'); return 1; }
    /** The last red full run of these very files, before this command's own, and what to say of it. */
    let before;
    const when = () => `these very files were red at ${before.at} in ${before.red.join(', ')}`;
    /** By a branch's own runner, or one its line does not name: the fault may be that runner's, and main's judges here. */
    const others = () => before.runner !== runnerOf(tools());
    /** These files have a green run that stands: main's runner made it. A branch's own full run is by the runner of the branch. */
    const judged = () => { const r = record(built.tip); return r?.verdict === 'pass' && r.runner === runnerOf(tools()); };
    const stacked = () => {
      say(`stacked on main (${short(base)}):\n${listed()}`);
      before = redBefore(dir, tree(built.tip), runnerOf(tools()));
      if (!before) return;
      if (others()) say(`${when()}, by a runner that is not known to be main's: main's runs them now`);
      else if (record(built.tip)?.at === before.at) say(`${when()}. A second run can only hide that: node tools/ci/stack.mjs --search ${built.tip} looks for the branch that brought it`);
      // Another run is on record since, the branch's own or a quick one, and --search would look for what that one says.
      else if (!judged()) say(`${when()}. Main's runner runs them again now, which can only hide that`);
    };
    stacked();
    const old = record(built.tip);
    if (old?.verdict === 'pass' && !judged()) say('these files have a green run, but not by main\'s runner, which runs them now');
    if (!judged()) {
      // Early stop: branches that are green alone go red together in the gates and the types first. Found here, in less
      // than a minute and with no turn, they never cost a full run. A tree a quick run has passed has passed these.
      const early = old?.verdict === 'partial' ? 0 : (await ci(runner(), [built.tip, '--only', 'static'], { cwd })).code;
      if (early === 1) {
        say('red before the full run, so there was none: fix what the lines above name, or stack without the branch that brought it');
        return 1;
      }
      if (early !== 0) return nothing();
      let had;
      const code = await withTurn(built.tip, `a stack of ${built.on.length} (${built.on.map((b) => b.name).join(', ')})`, async (env) => {
        const now = await fetched(cwd);
        if (now !== base) {
          say(`main moved to ${short(now)} meanwhile: stacking again`);
          base = now;
          built = build(wt, base, branches, say);
          if (!built.on.length) return 1;
          stacked();
        }
        had = record(built.tip)?.at;
        return (await ci(runner(), [built.tip], { cwd, env })).code;
      });
      if (!built.on.length) { say('nothing is left to stack'); return 1; }
      const rec = record(built.tip);
      // It lost its turn, or broke: it left no verdict of its own, and one from an earlier run is not its word.
      if ((code !== 0 && code !== 1) || !rec || rec.at === had) return nothing();
      if (code !== 0 || rec.verdict !== 'pass') {
        say(`the stack is red in ${redOf(rec.steps).join(', ')}; nothing to push. Which branch brought it: node tools/ci/stack.mjs --search ${built.tip}`);
        return 1;
      }
    }
    const branch = `stack-${short(built.tip)}`;
    git(['branch', '-f', branch, built.tip], { cwd });
    say(`green: ${branch}\n${listed()}`);
    if (before && others()) say(`but ${when()}, by a runner that is not known to be main's: the fault may be in that runner. Find it before the push`);
    else if (before) say(`but ${when()}, and nothing in them changed since: that is a race, in the test or in what it tests (.claude/rules/e2e.md), or the computer (a check that did not finish). Find it before the push`);
    const scripts = (sha) => { const s = JSON.parse(git(['show', `${sha}:package.json`], { cwd })).scripts ?? {}; return [s.test, s['test:tools']].join('\n'); };
    const own = git(['diff', '--name-only', base, built.tip, '--', 'tools'], { cwd }).split('\n').filter((f) => RUNNER.test(f) || f === 'tools/ci-local.sh').concat(scripts(base) === scripts(built.tip) ? [] : 'package.json, its test scripts');
    if (own.length) say(`it changes local CI itself (${own.join(', ')}), and main's runner judged it: before the push, run its own too, in a worktree of ${branch}: bash tools/ci-local.sh`);
    // By its commit, never by the branch's name: a branch can move, and --status answers for this tree alone.
    say(`to push, once that is granted:\n  bash tools/ci-local.sh --status ${built.tip} && git push origin ${built.tip}:refs/heads/main`);
    return 0;
  } finally { drop(); }
}

/**
 * Runs what was red on `tip` again, on main and with each commit of the stack added, side by side under one turn, and
 * names the commit that brought it. It drops nothing and runs nothing twice: a red that does not come back is unsteady,
 * and a second try would only hide that. A red that nothing can run again (plan.mjs leftOut) it says beside any answer.
 * 0 when it could name one, or main, for all that was red.
 */
export async function search(ref, { cwd, say, runner = fileURLToPath(new URL('./run.mjs', import.meta.url)) }) {
  const { dir, tree, record, withTurn } = clone(cwd, say);
  const tip = git(['rev-parse', '--verify', '-q', `${ref}^{commit}`], { cwd });
  if (record(tip)?.verdict !== 'fail') throw new Failure(`${short(tip)} has no red run to search`);
  const { steps } = record(tip);
  const left = leftOut(steps);
  const unsearched = left.map((s) => `${s.name}: ${s.result}`).join('; ');
  if (!canRunAgain(steps)) throw new Failure(`nothing of what was red can run again alone: ${unsearched}. Compare what it names with what each branch changes`);
  const base = git(['merge-base', 'origin/main', tip], { cwd });
  const commits = [base, ...git(['rev-list', '--reverse', '--first-parent', `${base}..${tip}`], { cwd }).split('\n').filter(Boolean)];
  if (commits.length < 2 || commits.length > MOST + 1) throw new Failure(`${short(tip)} has ${commits.length - 1} commits on main: a stack has 1 to ${MOST}`);
  const subject = (sha) => git(['log', '-1', '--format=%s', sha], { cwd });
  // Under one turn, each at a full run's weight: a prefix that starved would be red for the load.
  const runs = await withTurn(tip, `a search of the stack ${short(tip)}`, (env) => Promise.all(commits.map((c) => ci(runner, [c, '--again', tip], { cwd, env, show: false }))));
  const odd = runs.find((r) => r.code !== 0 && r.code !== 1);
  if (odd) throw new Failure(`one of the runs verified nothing, so there is no answer:\n${odd.out.trim()}`);
  runs.forEach((r, i) => say(`${r.code ? 'red  ' : 'green'} ${i ? `with ${short(commits[i])} «${subject(commits[i])}»` : `main (${short(base)})`}`));
  const { at, why } = guilty(runs.map((r) => r.code === 1));
  logRun(dir, { at: new Date().toISOString(), tree: tree(tip), commit: tip, kind: 'search', verdict: at === null ? 'unsteady' : at ? commits[at] : 'main', red: steps.filter((s) => s.files).map(({ name, files }) => ({ name, files })), left: left.map((s) => s.name) });
  if (at === null) say(`unsteady${left.length ? ', in what could run again' : ''}: ${why}. That is a bug of the test or of what it tests, and no branch is to blame for it yet: find the race (.claude/rules/e2e.md), do not just run it again`);
  else if (!at) say('main is red without any of them');
  else say(`it came with ${short(commits[at])} «${subject(commits[at])}»${at > 1 ? ', alone or together with one before it' : ''}. Stack the others without it, and without what builds on it`);
  if (left.length) say(`not searched, since nothing can run it again alone, and it is still red: ${unsearched}. Compare what it names with what each branch changes`);
  return at === null || left.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let code = 2;
  try {
    const { values: o, positionals } = parseArgs({ allowPositionals: true, options: { search: { type: 'string' } } });
    if (o.search ? positionals.length : !positionals.length) throw new Failure('usage: stack.mjs <branch>[=<message file>]...  or  stack.mjs --search <commit>');
    const at = { cwd: git(['rev-parse', '--show-toplevel'], { cwd: process.cwd() }), say: (line) => console.log(`stack: ${line}`) };
    code = o.search ? await search(o.search, at) : await stack(positionals, at);
  } catch (e) { console.error(e instanceof Failure ? `stack: ${e.message}` : e); }
  process.exit(code);
}
