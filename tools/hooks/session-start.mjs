#!/usr/bin/env node
// SessionStart hook: a few lines of context an agent needs before it touches anything here: where the branch stands
// against origin/main, whether this checkout's rules are older than origin/main's (Law 9: a session launched in the
// clone reads the clone's CLAUDE.md, which agents never update), whether local CI passed this tree, whether the owner's
// live Fleet runs on this machine (so no process is ever killed by pattern), where the roadmap is and the next free ADR
// number. Reads only; no network; always exits 0 (docs/standards/agent-tooling.md §3).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fromLaunchFolder, hookRoot, isMainCheckout, readHookInput, startedAs } from './stop-gates.mjs';

const git = (root, args) => { try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).trim(); } catch { return null; } };

/** Pure: the lines printed, from the facts gathered. */
export function summaryLines(f) {
  const lines = ['Fleet session context (tools/hooks/session-start.mjs):'];
  const pos = f.ahead === null ? 'no origin/main to compare with' : `${f.ahead} ahead / ${f.behind} behind origin/main as of the last fetch`;
  lines.push(`- Branch ${f.branch ?? '(detached)'}${f.root ? ` in ${f.root}` : ''}: ${pos}; ${f.dirty ? `${f.dirty} uncommitted path(s)` : 'clean'}.`);
  if (f.staleRules) lines.push(`- Your rules are older than origin/main's (${f.staleRules} file(s) in CLAUDE.md, .claude/ or tools/hooks/ changed there): read git show origin/main:CLAUDE.md, and every rule or skill you use, from origin/main before you go on. ${f.rulesFromClone ? "Updating the checkout they came from is the owner's (Law 9)." : 'Rebase your branch on origin/main to get them.'}`);
  if (f.ci) lines.push(`- Local CI for HEAD's tree: ${f.ci.verdict}, ${f.ci.minutesAgo} min ago${f.ci.verdict === 'pass' ? '' : ' (not green: fix and rerun bash tools/ci-local.sh)'}.`);
  else lines.push("- Local CI has not run on HEAD's tree: bash tools/ci-local.sh before anything goes to main (Law 7).");
  if (f.liveNode) lines.push(`- The owner's live Fleet runs here (fleet-node pid ${f.liveNode}, data in ~/.fleet): never kill by pattern, never touch ~/.fleet or ~/.claude; tests use temp dirs.`);
  lines.push(`- Roadmap: node tools/roadmap/roadmap.mjs ready (/auto-roadmap-view; the issues labelled roadmap). Next free ADR: ${f.nextAdr}.`);
  if (!f.hooksPath) lines.push("- Git hooks are off in this clone. Turning them on (sh tools/hooks/install.sh) writes the git config every worktree shares: the owner's to do (Law 9).");
  return lines;
}

/**
 * Are this repository's git hooks on? `install.sh` writes `tools/hooks`; Claude Code's worktree tools rewrite it to the
 * clone's absolute `<clone>/tools/hooks` when they make a worktree (seen 2026-12-17). Both are on, the absolute one only
 * when it is `tools/hooks` of one of `checkouts` (this one or the clone's) and holds the `pre-push` hook.
 */
export function hooksOn(value, checkouts = [], exists = fs.existsSync, real = realOr) {
  if (typeof value !== 'string') return false;
  if (value === 'tools/hooks') return true;
  if (!path.isAbsolute(value)) return false;
  const want = real(path.resolve(value));
  return checkouts.some((c) => real(path.resolve(c, 'tools', 'hooks')) === want) && exists(path.join(want, 'pre-push'));
}

/** A path with symlinks and the file system's own letter case resolved, or the path as given when it does not exist. */
function realOr(p) { try { return fs.realpathSync.native(p); } catch { return p; } }

/** ADR numbers in a list of file names. */
const adrNumbers = (names) => names.map((f) => /^ADR-(\d{3})/.exec(path.basename(f))?.[1]).filter(Boolean).map(Number);

export function gather(root, home = os.homedir(), env = process.env) {
  const branch = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const hasMain = git(root, ['rev-parse', '-q', '--verify', 'origin/main']) !== null;
  const counts = hasMain ? git(root, ['rev-list', '--left-right', '--count', 'HEAD...origin/main']) : null;
  const [ahead, behind] = counts ? counts.split(/\s+/).map(Number) : [null, null];
  const status = git(root, ['status', '--porcelain']) ?? '';
  const dirty = status ? status.split('\n').length : 0;
  let ci = null;
  const tree = git(root, ['rev-parse', 'HEAD^{tree}']);
  const common = git(root, ['rev-parse', '--git-common-dir']);
  if (tree && common) {
    try {
      const rec = JSON.parse(fs.readFileSync(path.join(path.resolve(root, common), 'fleet-ci', `${tree}.json`), 'utf8'));
      ci = { verdict: rec.verdict, minutesAgo: Math.round((Date.now() - Date.parse(rec.at)) / 60000) };
    } catch { /* no run */ }
  }
  // The one read of the owner's Fleet data dir agents are allowed (CLAUDE.md): its node.lock (a pid and a command
  // line, nothing secret), to warn. A pid counts only while it still runs a fleet-node (pids get reused).
  let liveNode = null;
  try {
    const dataDir = env.FLEET_NODE_DATA ? path.resolve(env.FLEET_NODE_DATA) : path.join(home, '.fleet', 'node');
    const lock = JSON.parse(fs.readFileSync(path.join(dataDir, 'node.lock'), 'utf8'));
    if (typeof lock.pid === 'number') {
      process.kill(lock.pid, 0);
      const cmd = execFileSync('ps', ['-o', 'command=', '-p', String(lock.pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if ((lock.command && cmd === lock.command) || /fleet-node|node\/src\/main\.ts/.test(cmd)) liveNode = lock.pid;
    }
  } catch { /* none, not running, or another program now has that pid */ }
  // The next free ADR counts origin/main's too: this checkout may be behind (Law 9), and two agents once took one number.
  let nextAdr = 'ADR-001';
  let nums = [];
  try { nums = adrNumbers(fs.readdirSync(path.join(root, 'docs/decisions'))); } catch { /* none yet */ }
  if (hasMain) nums = nums.concat(adrNumbers((git(root, ['ls-tree', '--name-only', 'origin/main', 'docs/decisions/']) ?? '').split('\n')));
  if (nums.length) nextAdr = `ADR-${String(Math.max(...nums) + 1).padStart(3, '0')}`;
  // A session reads CLAUDE.md, .claude/ and the hook scripts from the folder it was launched in ($CLAUDE_PROJECT_DIR),
  // wherever it works now: the rules origin/main changed since that checkout's base are what it was not told.
  const rulesFrom = env.CLAUDE_PROJECT_DIR || root;
  const changed = hasMain ? git(rulesFrom, ['diff', '--name-only', 'HEAD...origin/main', '--', 'CLAUDE.md', '.claude', 'tools/hooks']) : null;
  const staleRules = changed ? changed.split('\n').filter(Boolean).length : 0;
  const rulesFromClone = isMainCheckout(rulesFrom);
  const clone = common ? path.dirname(path.resolve(root, common)) : root;
  const hooksPath = hooksOn(git(root, ['config', '--get', 'core.hooksPath']), [root, clone]);
  return { root, branch, ahead, behind, dirty, ci, liveNode, nextAdr, hooksPath, staleRules, rulesFromClone };
}

if (startedAs(import.meta.url)) {
  fromLaunchFolder();
  try {
    // The hook's input names where the session is now (after EnterWorktree and a compaction, its own worktree).
    const root = hookRoot(readHookInput());
    console.log(summaryLines(gather(root)).join('\n'));
  } catch { /* context is a help, never a blocker */ }
  process.exit(0);
}
