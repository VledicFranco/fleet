#!/usr/bin/env node
// The autonomous lane's classifier (ADR-003, docs/standards/autonomous-lane.md). It reads the commits that would go to
// main (origin/main..HEAD) and says whether an agent may push them without asking the owner:
//   node tools/ops/autonomy.mjs            the verdict and every reason, in words
//   node tools/ops/autonomy.mjs --json     the same as JSON: { lane, head, reasons, attention, files, lines }
// Exit 0: `lane: autonomous`. Exit 1: `lane: owner` (the reasons say why). Exit 2: it could not read what it needs.
// It never pushes, never changes anything, and never turns the switch on.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MAX_LINES = 800;

/** Paths only the owner changes (matched whatever the case: the owner's disk ignores it, so `claude.md` is CLAUDE.md): the rules and their checks, dependencies, and the code and tests that hold P-1…P-5. */
export const OWNER_ONLY = [
  { re: /(^|\/)CLAUDE\.md$/i, why: 'the agents\' instructions (CLAUDE.md)' },
  { re: /^\.claude\//i, why: 'the agents\' rules, skills, agents and settings (.claude/)' },
  { re: /^\.github\//i, why: 'GitHub workflows (.github/)' },
  { re: /(^|\/)\.gitmodules$/i, why: 'git submodules (.gitmodules): content no diff here shows' },
  { re: /(^|\/)\.gitattributes$/i, why: 'how git diffs and reads files (.gitattributes), which this classifier relies on' },
  { re: /^tools\//i, why: 'the gates, hooks, local CI and this classifier (tools/)' },
  { re: /^scripts\//i, why: 'install scripts (scripts/)' },
  { re: /^docs\/standards\//i, why: 'the standards agents follow (docs/standards/)' },
  { re: /^docs\/decisions\//i, why: 'the decisions (docs/decisions/)' },
  { re: /^docs\/spikes\//i, why: 'evidence from real Claude Code (docs/spikes/)' },
  { re: /(^|\/)package\.json$|(^|\/)package-lock\.json$|(^|\/)\.npmrc$/i, why: 'a dependency (package.json, the lockfile, .npmrc): code nobody here wrote' },
  { re: /^packages\/hub\/src\/auth\//i, why: 'who is who: the hub\'s auth (P-1, credentials decide the actor)' },
  { re: /^packages\/hub\/src\/rules\/(arbitration|index)\.ts$/i, why: 'who may act on a session (arbitration, and the door that exports it)' },
  { re: /^packages\/mcp\/src\/main\.ts$/i, why: 'the supervisor\'s MCP process, which decides which tools it registers' },
  { re: /^packages\/(hub|node)\/src\/main\.ts$/i, why: 'how a process starts: bind address, data dir, roots, auth wiring' },
  { re: /^packages\/hub\/src\/api\//i, why: 'the hub\'s routes: which are owner-only, arbitration and audit, the supervisor\'s charter (P-1, D-3)' },
  { re: /^packages\/mcp\/src\/tools\.ts$/i, why: 'what the supervisor can do (its MCP tools)' },
  { re: /^packages\/claude\/src\/(launch|cli)\.ts$/i, why: 'the environment stripping and `claude auth status` (P-3, P-4)' },
  { re: /^packages\/node\/src\/accounts\/dirs\.ts$/i, why: 'adopting an existing Claude config dir (P-2)' },
  { re: /^packages\/(claude|terminal)\/src\/index\.ts$/i, why: 'the door that re-exports the code that holds P-3 and process cleanup (a local export there shadows it)' },
  { re: /^packages\/node\/src\/accounts\/index\.ts$/i, why: 'the door that re-exports account adoption' },
  { re: /^packages\/e2e\/src\/ui\.ts$/i, why: 'the browser helpers every held e2e spec relies on' },
  { re: /^packages\/e2e\/src\/repo\.ts$/i, why: 'the test repository the held release spec builds its releases from' },
  { re: /^tsconfig\.json$/i, why: 'what the typecheck checks' },
  { re: /^packages\/terminal\/src\/proctree\.ts$/i, why: 'which processes Fleet may signal (the owner\'s live Fleet runs on this machine)' },
  { re: /^packages\/e2e\/tests\/live\.spec\.ts$/i, why: 'the live suite, which spends tokens on the owner\'s account' },
  { re: /^packages\/e2e\/(playwright\.config\.ts|src\/harness\.ts)$/i, why: 'what the e2e suite runs and how it isolates itself from the owner\'s data' },
  { re: /^packages\/keeper\//i, why: 'fleet-keeper: what code runs as the hub and the nodes, who may release it, and which processes it signals (ADR-006)' },
  { re: /^packages\/(hub|node)\/src\/keeper\//i, why: 'the keeper channel: the release requests and the sockets the keeper hands over (ADR-006)' },
  { re: /^packages\/hub\/src\/fleet\/releases\.ts$/i, why: 'who may release (the owner\'s switch for the supervisor) and the rollout to the nodes (ADR-006)' },
  { re: /^packages\/protocol\/src\/keeper\.ts$/i, why: 'the keeper channel: the release id and ref rules that keep release paths inside the keeper\'s folder and options away from git (ADR-006)' },
];

/** In the lane, but a reviewer checks them as rules: the classifier names them (it does not refuse them). */
export const ATTENTION = [
  { re: /^packages\/node\/src\/daemon\/daemon\.ts$/i, why: 'the supervisor\'s allowedTools and MCP config (with the API token) are set here' },
  { re: /^packages\/fake-claude\//i, why: 'the hygiene suite relies on its leftover-process switches' },
  { re: /^packages\/mcp\/src\/client\.ts$/i, why: 'what each supervisor tool sends to the hub' },
  { re: /^packages\/node\/src\/session\/managed-session\.ts$/i, why: 'it writes the MCP config (with the API token) and passes allowedTools to claude' },
  { re: /^packages\/node\/src\/daemon\/(extras|update)\.ts$/i, why: 'the supervisor\'s MCP server (with the API token), and when a node stops its sessions to update' },
  { re: /^packages\/node\/src\/session\/signals\.ts$/i, why: 'when a node may restart under a session (turns, typing) and whether a node release passes its canary' },
];

/** Existing tests that hold the rules: a new test may be added beside them, these change only with the owner. */
export const HELD_TESTS = [
  'packages/e2e/tests/hygiene.spec.ts',
  'packages/e2e/tests/platform.spec.ts',
  'packages/e2e/tests/supervisor.spec.ts',
  'packages/hub/src/auth/auth.test.ts',
  'packages/hub/src/rules/rules.test.ts',
  'packages/hub/src/api/routes.test.ts',
  'packages/claude/src/launch.test.ts',
  'packages/claude/src/classify.test.ts',
  'packages/e2e/tests/release.spec.ts',
  'packages/hub/src/fleet/fleet.test.ts',
  'packages/hub/src/api/handover.test.ts',
  'packages/keeper/src/releases/procs.test.ts',
  'packages/node/src/session/signals.test.ts',
  'packages/node/src/daemon/update.test.ts',
];

const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/;
const RFC = 'docs/rfcs/001-fleet.md';

/**
 * Pure: the verdict from what was read.
 * facts = { switchValue: string|null, fastForward: boolean, files: [{ status: 'A'|'M'|'D'|'R…', path, oldPath? }],
 *           lines: number, binary?: string[], gitlinks?: string[], rfcOutsideTasks: boolean, ciGreen: boolean,
 *           headPaths?: string[] }
 */
export function classify(f) {
  const reasons = [];
  if (f.switchValue !== 'on') reasons.push(`the lane is switched off (AGENT_AUTONOMY is ${f.switchValue === null ? 'unset or unreadable' : JSON.stringify(f.switchValue)}); only the owner turns it on`);
  if (!f.fastForward) reasons.push('HEAD does not contain origin/main: the push would not be a fast-forward (merge or rebase on origin/main first; never force)');
  if (!f.files.length) reasons.push('nothing to push: HEAD is origin/main');
  // Every spelling HEAD has of each path and folder, by its lower case: two spellings of one name land on one file on
  // the owner's disk, and whichever git writes last wins there, unseen by review and CI.
  const spellings = new Map();
  for (const p of f.headPaths ?? []) {
    const parts = p.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const sub = parts.slice(0, i).join('/');
      const k = sub.toLowerCase();
      if (!spellings.has(k)) spellings.set(k, new Set());
      spellings.get(k).add(sub);
    }
  }
  const twin = (p) => {
    const parts = p.split('/');
    for (let i = 1; i <= parts.length; i++) if ((spellings.get(parts.slice(0, i).join('/').toLowerCase())?.size ?? 0) > 1) return parts.slice(0, i).join('/');
    return null;
  };
  for (const g of f.gitlinks ?? []) reasons.push(`${g}: a submodule (gitlink), content no diff here shows`);
  for (const file of f.files) {
    if (file.status !== 'D') { const t = twin(file.path); if (t) reasons.push(`${file.path}: ${t} has another spelling that differs only in case in this change's tree`); }
    for (const p of [file.path, file.oldPath].filter(Boolean)) {
      // The owner's disk folds case (and more: APFS reads `ſ` as `s`), so a name that is not plain ASCII, or that
      // differs only in case from another, could land on an owner-only file. Such names go to the owner.
      if (/[^\x20-\x7e]/.test(p)) { reasons.push(`${p}: a name outside plain ASCII, which the owner's disk may fold onto another file`); continue; }
      const rule = OWNER_ONLY.find((r) => r.re.test(p));
      if (rule) reasons.push(`${p}: ${rule.why}`);
      const lower = p.toLowerCase();
      // A held test changes only with the owner; adding another spelling of one is changing it too.
      if (HELD_TESTS.includes(lower) && (file.status !== 'A' || !HELD_TESTS.includes(p))) reasons.push(`${p}: an existing test that holds the rules (add a new test beside it instead)`);
      if (lower === RFC.toLowerCase() && p !== RFC) reasons.push(`${p}: another spelling of the RFC`);
      if (file.status === 'D' && TEST.test(p)) reasons.push(`${p}: deletes a test`);
    }
  }
  if (f.rfcOutsideTasks) reasons.push('docs/rfcs/001-fleet.md: changes outside §9 (the task list): the plan and the scope rules are the owner\'s');
  for (const b of f.binary ?? []) reasons.push(`${b}: a binary change, which no diff here can read`);
  if (f.lines > MAX_LINES) reasons.push(`${f.lines} lines change (the lane takes at most ${MAX_LINES}): a change this size gets the owner's eye`);
  if (!f.ciGreen) reasons.push("local CI is not green for HEAD's tree: bash tools/ci-local.sh, then ask again");
  const attention = [...new Set(f.files.flatMap((file) => [file.path, file.oldPath].filter(Boolean)
    .flatMap((p) => ATTENTION.filter((a) => a.re.test(p)).map((a) => `${p}: ${a.why}`))))];
  return { lane: reasons.length ? 'owner' : 'autonomous', reasons: [...new Set(reasons)], attention };
}

/**
 * Pure: does the RFC change anywhere above its task list? §9 is its last section, so the lane's rule is that every
 * line up to and including the `## 9.` heading is the same on both sides. Compares the texts, never a diff (a diff
 * follows the user's colour, external-diff and textconv settings). A side without the heading counts as changed.
 */
export function rfcOutsideTasks(oldText, newText) {
  const head = (text) => {
    const lines = text.split('\n');
    const i = lines.findIndex((l) => /^## 9\. /.test(l));
    return i < 0 ? null : lines.slice(0, i + 1).join('\n');
  };
  const a = head(oldText), b = head(newText);
  return a === null || b === null || a !== b;
}

/** Pure: `git diff --name-status -z -M` output to [{ status, path, oldPath? }] (names exactly as stored, never quoted). */
export function parseNameStatus(z) {
  const t = z.split('\0');
  const out = [];
  for (let i = 0; i < t.length && t[i];) {
    const status = t[i];
    if (/^[RC]/.test(status)) { out.push({ status, path: t[i + 2], oldPath: t[i + 1] }); i += 3; }
    else { out.push({ status, path: t[i + 1] }); i += 2; }
  }
  return out;
}

/** Pure: `git diff --numstat -z -M` output to the lines changed and the paths git could not count (binary). */
export function parseNumstat(z) {
  const t = z.split('\0');
  let lines = 0;
  const binary = [];
  for (let i = 0; i < t.length && t[i];) {
    // One record: added, deleted, and the name, which may hold tabs; an empty name means a rename whose old and new
    // names are the next two fields.
    const m = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(t[i]);
    if (!m) throw new Error(`unreadable numstat record ${JSON.stringify(t[i])}`);
    let name = m[3];
    if (name === '') { name = t[i + 2]; i += 3; } else i += 1;
    if (m[1] === '-' || m[2] === '-') binary.push(name);
    else lines += Number(m[1]) + Number(m[2]);
  }
  return { lines, binary };
}

/** Pure: the paths `git diff --raw -z` shows as a submodule (mode 160000) on either side. */
export function parseGitlinks(z) {
  const t = z.split('\0');
  const out = [];
  for (let i = 0; i < t.length && t[i];) {
    if (!/^:\d{6} \d{6} \S+ \S+ [A-Z]\d*$/.test(t[i])) throw new Error(`unreadable raw record ${JSON.stringify(t[i])}`);
    const [oldMode, newMode, , , status] = t[i].slice(1).split(' ');
    const names = /^[RC]/.test(status) ? [t[i + 1], t[i + 2]] : [t[i + 1]];
    if (oldMode === '160000' || newMode === '160000') out.push(names[names.length - 1]);
    i += 1 + names.length;
  }
  return out;
}

/**
 * Reads the facts from git. `base` is what main is (origin/main); `switchValue`, when given, stands in for the
 * repository variable (tests); `ci` says whether to ask local CI.
 */
export function read(root, { base = 'origin/main', switchValue, ci = true } = {}) {
  // -z with quotePath off: a name is read as stored. No replace refs, no colour, no external diff or textconv, every
  // submodule change shown: what the classifier reads is what is in the commits.
  const git = (args) => execFileSync('git', ['--no-replace-objects', '-c', 'core.quotePath=false', '-c', 'color.ui=never', '-c', 'diff.ignoreSubmodules=none', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  const head = git(['rev-parse', 'HEAD']).trim();
  if (switchValue === undefined) {
    switchValue = null;
    try { switchValue = execFileSync('gh', ['variable', 'get', 'AGENT_AUTONOMY'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15_000 }).trim(); } catch { /* unset or unreadable: closed */ }
  }
  let fastForward = true;
  try { git(['merge-base', '--is-ancestor', base, 'HEAD']); } catch { fastForward = false; }
  const range = `${base}...HEAD`;
  const plain = ['--no-color', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', '-z', '-M'];
  const files = parseNameStatus(git(['diff', '--name-status', ...plain, range]));
  const { lines, binary } = parseNumstat(git(['diff', '--numstat', ...plain, range]));
  const gitlinks = parseGitlinks(git(['diff', '--raw', ...plain, range]));
  let rfc = false;
  const mergeBase = git(['merge-base', base, 'HEAD']).trim();
  const headPaths = git(['ls-tree', '-r', '-z', '--name-only', 'HEAD']).split('\0').filter(Boolean);
  if (files.some((f) => f.path === RFC || f.oldPath === RFC)) {
    const blob = (ref) => { try { return git(['cat-file', 'blob', `${ref}:${RFC}`]); } catch { return ''; } };
    rfc = rfcOutsideTasks(blob(mergeBase), blob('HEAD'));
  }
  let ciGreen = false;
  if (ci) { try { execFileSync('bash', [path.join(root, 'tools/ci-local.sh'), '--status', head], { cwd: root, stdio: 'ignore' }); ciGreen = true; } catch { /* not green */ } }
  return { head, facts: { switchValue, fastForward, files, lines, binary, rfcOutsideTasks: rfc, ciGreen, headPaths, gitlinks } };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  let r;
  try { r = read(root); } catch (e) { console.error(`autonomy: could not read the change: ${e.message}`); process.exit(2); }
  const v = classify(r.facts);
  const out = { lane: v.lane, head: r.head, reasons: v.reasons, attention: v.attention, files: r.facts.files.map((f) => `${f.status} ${f.path}`), lines: r.facts.lines };
  if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 1));
  else {
    console.log(`lane: ${v.lane} (HEAD ${r.head.slice(0, 7)}, ${out.files.length} file(s), ${out.lines} line(s))`);
    for (const why of v.reasons) console.log(`  - ${why}`);
    for (const a of v.attention) console.log(`  attention (the review must check it): ${a}`);
    if (v.lane === 'owner') console.log('Hand it to the owner: /auto-release, with these reasons in the ask.');
  }
  process.exit(v.lane === 'autonomous' ? 0 : 1);
}
