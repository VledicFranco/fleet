#!/usr/bin/env node
// SessionStart hook: a few lines of context an agent needs before it touches anything here: where the branch stands
// against origin/main, whether local CI passed this tree, whether the owner's live Fleet runs on this machine (so no
// process is ever killed by pattern), the open roadmap tasks and the next free ADR number. Reads only; no network;
// always exits 0 (docs/standards/agent-tooling.md §3).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const git = (root, args) => { try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).trim(); } catch { return null; } };

/** Pure: the lines printed, from the facts gathered. */
export function summaryLines(f) {
  const lines = ['Fleet session context (tools/hooks/session-start.mjs):'];
  const pos = f.ahead === null ? 'no origin/main to compare with' : `${f.ahead} ahead / ${f.behind} behind origin/main`;
  lines.push(`- Branch ${f.branch ?? '(detached)'}: ${pos}; ${f.dirty ? `${f.dirty} uncommitted path(s)` : 'clean'}.`);
  if (f.ci) lines.push(`- Local CI for HEAD's tree: ${f.ci.verdict}, ${f.ci.minutesAgo} min ago${f.ci.verdict === 'pass' ? '' : ' (not green: fix and rerun bash tools/ci-local.sh)'}.`);
  else lines.push("- Local CI has not run on HEAD's tree: bash tools/ci-local.sh before anything goes to main (Law 7).");
  if (f.liveNode) lines.push(`- The owner's live Fleet runs here (fleet-node pid ${f.liveNode}, data in ~/.fleet): never kill by pattern, never touch ~/.fleet or ~/.claude; tests use temp dirs.`);
  if (f.openTasks !== null) lines.push(`- Roadmap: ${f.openTasks} open task(s) in docs/rfcs/001-fleet.md §9 (/auto-roadmap). Next free ADR: ${f.nextAdr}.`);
  if (!f.hooksPath) lines.push('- Git hooks are off in this clone: sh tools/hooks/install.sh runs the gates before every push.');
  return lines;
}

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
  let openTasks = null;
  try { openTasks = (fs.readFileSync(path.join(root, 'docs/rfcs/001-fleet.md'), 'utf8').match(/^- \[ \] \*\*[A-Z]+-\d+\*\*/gm) ?? []).length; } catch { /* no RFC */ }
  let nextAdr = 'ADR-001';
  try {
    const nums = fs.readdirSync(path.join(root, 'docs/decisions')).map((f) => /^ADR-(\d{3})/.exec(f)?.[1]).filter(Boolean).map(Number);
    if (nums.length) nextAdr = `ADR-${String(Math.max(...nums) + 1).padStart(3, '0')}`;
  } catch { /* none yet */ }
  const hooksPath = git(root, ['config', '--get', 'core.hooksPath']) === 'tools/hooks';
  return { branch, ahead, behind, dirty, ci, liveNode, openTasks, nextAdr, hooksPath };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
    console.log(summaryLines(gather(root)).join('\n'));
  } catch { /* context is a help, never a blocker */ }
  process.exit(0);
}
