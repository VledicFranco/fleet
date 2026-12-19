#!/usr/bin/env node
// Stop hook: before an agent ends its turn with changes in the tree (or commits not yet on origin/main), the gates
// run, and a red one sends the agent back to fix the cause (exit 2, the failures on stderr; CLAUDE.md, Law 1).
// Never on a clean checkout that matches origin/main, never twice for the same tree (the green ones are remembered),
// and never in a loop: when the agent is already continuing because of this hook and the same failure is still there,
// or after three sends in a row, the stop goes through with a note. Writes only tmp/.cache/stop-gates.json.
// Never prompts, never performs or gates an irreversible act (docs/standards/agent-tooling.md §3).
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import tty from 'node:tty';
import { fileURLToPath } from 'node:url';

export const MAX_SENDS = 3;
const KEEP_GREEN = 50;

/** Pure: run the gates for this tree? */
export function shouldRun({ changed, ahead, key, cache }) {
  if (!changed && !ahead) return false;
  return !(cache.green ?? []).includes(key);
}

/** Pure: after a red run, send the agent back ('block') or let the stop through ('release'), and the next cache. */
export function afterRed({ key, cache, session, stopHookActive }) {
  const prev = cache.red?.[session];
  const count = prev ? prev.count + 1 : 1;
  const repeat = stopHookActive && prev && prev.key === key;
  const verdict = repeat || count > MAX_SENDS ? 'release' : 'block';
  return { verdict, cache: { ...cache, red: { ...(cache.red ?? {}), [session]: { key, count: verdict === 'release' ? 0 : count } } } };
}

/** Pure: after a green run. */
export function afterGreen({ key, cache, session }) {
  const green = [...(cache.green ?? []).filter((k) => k !== key), key].slice(-KEEP_GREEN);
  const red = { ...(cache.red ?? {}) };
  delete red[session];
  return { ...cache, green, red };
}

const git = (root, args, opts = {}) => execFileSync('git', args, { cwd: root, encoding: 'buffer', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, maxBuffer: 256 * 1024 * 1024, ...opts });

/** A key for exactly this tree: HEAD, the status, the diff against HEAD and the content of every untracked file. */
export function treeKey(root) {
  const h = crypto.createHash('sha256');
  h.update(git(root, ['rev-parse', 'HEAD']));
  h.update(git(root, ['status', '--porcelain']));
  h.update(git(root, ['diff', 'HEAD', '--binary']));
  for (const f of git(root, ['ls-files', '--others', '--exclude-standard', '-z']).toString('utf8').split('\0').filter(Boolean)) {
    h.update(f);
    try { h.update(fs.readFileSync(path.join(root, f))); } catch { h.update('?'); }
  }
  return h.digest('hex');
}

/** A note for the owner on a stop that goes through: Claude Code shows a hook's `systemMessage` to the user. */
function tellOwner(text) {
  console.log(JSON.stringify({ systemMessage: text }));
}

/**
 * Is the module at `url` the script node was started with? By real path: `$CLAUDE_PROJECT_DIR` may run through a
 * symlink (macOS's /var is /private/var), and a plain URL comparison then skips the hook without a word.
 */
export function startedAs(url) {
  try { return fs.realpathSync.native(process.argv[1] ?? '') === fs.realpathSync.native(fileURLToPath(url)); } catch { return false; }
}

/**
 * Work from the folder the session was launched in, never from the one it stands in: a bare `git`, `ps` or `node` is
 * looked up in the working folder on Windows, and wherever PATH holds `.`, and a folder the session reads may hold one.
 */
export function fromLaunchFolder(env = process.env) {
  if (env.CLAUDE_PROJECT_DIR) { try { process.chdir(env.CLAUDE_PROJECT_DIR); } catch { /* stay: hookRoot runs nothing in cwd */ } }
}

/**
 * The pids above this process (parent, grandparent, …), from `ps`; empty where `ps` is missing. `dir` is where `ps`
 * runs: a trusted folder, never one the session is only reading (a bare command is looked up there on Windows).
 */
export function ancestorPids(pid = process.pid, max = 32, dir = undefined) {
  const out = [];
  let p = pid;
  for (let i = 0; i < max; i++) {
    let parent;
    try { parent = Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(p)], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch { break; }
    if (!parent || parent <= 1 || out.includes(parent)) break;
    out.push(parent);
    p = parent;
  }
  return out;
}

/** When a process started, in the form Claude Code writes into a worktree's lock (`ps -o lstart`, C locale, UTC). */
export function processStart(pid, dir = undefined) {
  try { return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' } }).trim() || null; } catch { return null; }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Pure: a C-locale UTC `lstart` ("Mon Dec 14 19:11:12 2026", padded or not) as epoch ms, or null. */
export function lstartMs(text) {
  const m = /^\s*[A-Za-z]{3}\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})\s*$/.exec(String(text ?? ''));
  const month = m ? MONTHS.indexOf(m[1]) : -1;
  return month < 0 ? null : Date.UTC(Number(m[6]), month, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
}

/**
 * The checkout to check: the session's own (Law 9). `$CLAUDE_PROJECT_DIR` stays the folder the session was launched in,
 * so after `EnterWorktree` it names the clone's own checkout while the work is in a worktree. The hook input's `cwd`
 * follows the session, but a session may also stand in another agent's worktree to read it. So `cwd` counts only when
 * it lies in a worktree of the launch folder's repository that Claude Code locked for this session: its lock reason
 * names the pid of the `claude` process (`claude session <name> (pid <n> start <time>)`), an ancestor of this hook that
 * started at that time; only that form counts, since an isolated subagent's worktree is locked
 * `claude agent <id> (pid <n> start <time>)` with the same pid, and that worktree is the subagent's (so a dead session's lock, its pid reused, is not taken for this one; a lock without a start
 * never counts). Else this session's one locked worktree, when there is exactly one (the session stands elsewhere, its
 * work is still there). Else the launch folder. Nothing runs in `cwd`: git and ps run in the launch folder, since a
 * folder the session reads may hold a planted `git`. A lock tells honest sessions apart; a hostile process of the same
 * user can forge one, as it can edit the hooks themselves.
 */
export function hookRoot(input, env = process.env, cwd = process.cwd(), ancestors = ancestorPids, startOf = processStart) {
  const launch = env.CLAUDE_PROJECT_DIR || cwd;
  const here = typeof input?.cwd === 'string' && input.cwd ? input.cwd : null;
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
  let listed = '';
  try { listed = execFileSync('git', ['worktree', 'list', '--porcelain', '-z'], { cwd: launch, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch {}
  // -z: every field ends in NUL and every entry in an empty field, so no path or lock reason can forge an entry
  const entries = listed.split('\0\0').map((e) => e.split('\0')).filter((f) => f[0].startsWith('worktree '));
  const pathOf = (f) => f[0].slice('worktree '.length);
  const lock = (f) => { const l = f.find((x) => x.startsWith('locked ')); return l ? /^locked claude session .*\(pid (\d+) start ([^)]*)\)/.exec(l) : null; };
  let up = null;
  const isMine = (f) => {
    const m = lock(f);
    const pid = Number(m?.[1]);
    if (!pid) return false;
    up ??= ancestors(process.pid, 32, launch);
    if (!up.includes(pid)) return false;
    // Same process, not a pid reused since: its start time is the lock's, give or take a clock step (Linux recomputes it).
    const locked = lstartMs(m[2]);
    const started = lstartMs(startOf(pid, launch));
    return locked !== null && started !== null && Math.abs(locked - started) <= 2000;
  };
  const at = here && real(here);
  if (at) {
    // The worktree that holds `cwd`: the longest worktree path containing it (worktrees may sit inside the clone's folder).
    let best = null;
    let bestLength = -1;
    for (const f of entries) {
      const w = real(pathOf(f));
      if (w && (at === w || at.startsWith(w + path.sep)) && w.length > bestLength) { best = f; bestLength = w.length; }
    }
    if (best && isMine(best)) return pathOf(best);
  }
  const own = entries.filter(isMine);
  return own.length === 1 ? pathOf(own[0]) : launch;
}

/**
 * What local CI strips from each step (tools/ci-local.sh's SCRUB, without its own test variable, and every FLEET_* and
 * FAKE_CLAUDE_* variable, the hub's tokens among them): the gates run the checkout's code, which may be a pull request
 * checked out there and not yet read, at the end of a turn.
 */
export const SCRUB_PREFIX = /^(FLEET|FAKE_CLAUDE)_/;
export const SCRUB = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'GEMINI_API_KEY', 'NPM_TOKEN', 'NODE_AUTH_TOKEN'];

/** Pure: the gates' environment, the session's without those variables, and the root they check. */
export function gateEnv(env, root) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (!SCRUB.includes(k) && !SCRUB_PREFIX.test(k)) out[k] = v;
  return { ...out, GATES_ROOT: root };
}

/** Is `root` the clone's own checkout (its git dir is the common one), where agents never work (Law 9)? */
export function isMainCheckout(root) {
  try {
    const out = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return fs.realpathSync.native(out(['rev-parse', '--absolute-git-dir'])) === fs.realpathSync.native(path.resolve(root, out(['rev-parse', '--git-common-dir'])));
  } catch { return false; }
}

/** The hook's JSON input, or {} when it is missing, malformed or not an object. */
export function readInput(text) {
  try { const v = JSON.parse(text || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}

/**
 * Reads the hook's input from fd 0 to its end. Never through `process.stdin`: touching it turns a pipe non-blocking,
 * and a read then fails with EAGAIN unless Claude Code already wrote everything. A terminal (a hand run) gives {}.
 */
export function readHookInput() {
  if (tty.isatty(0)) return {};
  try { return readInput(fs.readFileSync(0, 'utf8')); } catch { return {}; }
}

function main() {
  const input = readHookInput();
  const root = hookRoot(input);
  const session = String(input.session_id ?? 'unknown');
  let changed, ahead;
  try {
    changed = git(root, ['status', '--porcelain']).length > 0;
    let a = 0;
    try { a = Number(git(root, ['rev-list', '--count', 'origin/main..HEAD']).toString().trim()); } catch { /* no origin/main */ }
    ahead = a > 0;
  } catch { return 0; } // not a git checkout: nothing to check
  const cacheFile = path.join(root, 'tmp', '.cache', 'stop-gates.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { /* first run */ }
  const key = treeKey(root);
  if (!shouldRun({ changed, ahead, key, cache })) return 0;
  const save = (c) => { try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(c)); } catch { /* best effort */ } };
  const r = spawnSync(process.execPath, [path.join(root, 'tools/gates/run-gates.mjs')], { cwd: root, encoding: 'utf8', timeout: 60_000, env: gateEnv(process.env, root) });
  if (r.error || r.status === null) { tellOwner(`The gates did not run to a verdict for ${root} (${r.error?.message ?? r.signal}); run node tools/gates/run-gates.mjs`); return 0; }
  if (r.status === 0) { save(afterGreen({ key, cache, session })); return 0; }
  const next = afterRed({ key, cache, session, stopHookActive: Boolean(input.stop_hook_active) });
  save(next.cache);
  const red = r.stdout.split('\n').filter((l) => /^✗|^ {4}/.test(l)).slice(0, 60).join('\n');
  if (next.verdict === 'release') {
    tellOwner(`Gates still red for ${root} after a retry; stopping anyway:\n${red}`);
    return 0;
  }
  const notYours = isMainCheckout(root) ? "These are the files of the clone's own checkout, where agents never work (Law 9): if the failures are not from your changes, tell the owner instead of fixing them.\n" : '';
  process.stderr.write(`The gates are red for ${root}. Fix the cause before you stop (CLAUDE.md, Law 1; never relax a gate):\n${red}\n${notYours}`);
  return 2;
}

if (startedAs(import.meta.url)) {
  fromLaunchFolder();
  let code = 0;
  try { code = main(); } catch (e) { tellOwner(`stop-gates: ${e.message}`); code = 0; }
  process.exit(code);
}
