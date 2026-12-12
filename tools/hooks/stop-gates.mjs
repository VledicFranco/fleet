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
import { pathToFileURL } from 'node:url';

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

function main() {
  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { /* no input */ }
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
  const r = spawnSync(process.execPath, [path.join(root, 'tools/gates/run-gates.mjs')], { cwd: root, encoding: 'utf8', timeout: 60_000, env: { ...process.env, GATES_ROOT: root } });
  if (r.error || r.status === null) { tellOwner(`The gates did not run to a verdict (${r.error?.message ?? r.signal}); run node tools/gates/run-gates.mjs`); return 0; }
  if (r.status === 0) { save(afterGreen({ key, cache, session })); return 0; }
  const next = afterRed({ key, cache, session, stopHookActive: Boolean(input.stop_hook_active) });
  save(next.cache);
  const red = r.stdout.split('\n').filter((l) => /^✗|^ {4}/.test(l)).slice(0, 60).join('\n');
  if (next.verdict === 'release') {
    tellOwner(`Gates still red after a retry; stopping anyway:\n${red}`);
    return 0;
  }
  process.stderr.write(`The gates are red for this tree. Fix the cause before you stop (CLAUDE.md, Law 1; never relax a gate):\n${red}\n`);
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let code = 0;
  try { code = main(); } catch (e) { tellOwner(`stop-gates: ${e.message}`); code = 0; }
  process.exit(code);
}
