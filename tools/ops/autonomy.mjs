#!/usr/bin/env node
// The autonomous lane's classifier (ADR-003, docs/standards/autonomous-lane.md). It reads the commits that would go to
// main (origin/main..HEAD) and says whether an agent may push them without asking the owner:
//   node tools/ops/autonomy.mjs            the verdict and every reason, in words
//   node tools/ops/autonomy.mjs --json     the same as JSON: { lane, head, reasons, attention, files, lines }
// Exit 0: `lane: autonomous`. Exit 1: `lane: owner` (the reasons say why). Exit 2: it could not read what it needs.
// It never pushes, never changes anything, and never turns the switch on.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);

export const MAX_LINES = 800;

/** Paths only the owner changes (matched whatever the case: the owner's disk ignores it, so `claude.md` is CLAUDE.md): the rules and their checks, dependencies, and the code and tests that hold P-1…P-5. */
const OWNER_ONLY = [
  { re: /(^|\/)CLAUDE\.md$/i, why: 'the agents\' instructions (CLAUDE.md)' },
  { re: /^\.claude\//i, why: 'the agents\' rules, skills, agents and settings (.claude/)' },
  { re: /^\.github\//i, why: 'GitHub workflows (.github/)' },
  { re: /(^|\/)\.gitmodules$/i, why: 'git submodules (.gitmodules): content no diff here shows' },
  { re: /(^|\/)\.gitattributes$/i, why: 'how git diffs and reads files (.gitattributes), which this classifier relies on' },
  { re: /^tools\//i, why: 'the gates, hooks, local CI and this classifier (tools/)' },
  { re: /^scripts\//i, why: 'install scripts (scripts/)' },
  { re: /^deploy\//i, why: 'how Fleet runs: the image, what each container may do, the wall around a test environment (deploy/)' },
  { re: /^docs\/vision\.md$/i, why: 'what Fleet is for (docs/vision.md): every change is judged against it' },
  { re: /^docs\/standards\//i, why: 'the standards agents follow (docs/standards/)' },
  { re: /^docs\/decisions\//i, why: 'the decisions (docs/decisions/)' },
  { re: /^docs\/spikes\//i, why: 'evidence from real Claude Code (docs/spikes/)' },
  { re: /^docs\/(rfcs|research)\//i, why: 'the RFCs and research notes the owner removed (ADR-009, docs/decisions/README.md): code comments still point at them' },
  { re: /(^|\/)package\.json$|(^|\/)package-lock\.json$|(^|\/)\.npmrc$/i, why: 'a dependency (package.json, the lockfile, .npmrc): code nobody here wrote' },
  { re: /^packages\/hub\/src\/auth\//i, why: 'who is who: the hub\'s auth (P-1, credentials decide the actor)' },
  { re: /^packages\/hub\/src\/rules\/(arbitration|index)\.ts$/i, why: 'who may act on a session (arbitration, and the door that exports it)' },
  { re: /^packages\/hub\/src\/(standing-rules\/|rule-ports\.ts$)|^packages\/protocol\/src\/rules\.ts$|^packages\/mcp\/src\/rules\.ts$/i, why: 'what is done without asking the owner: which acts a standing rule may cover and how far, who grants one, and what the supervisor may do with it (H-10)' },
  { re: /^packages\/mcp\/src\/main\.ts$/i, why: 'the supervisor\'s MCP process, which decides which tools it registers' },
  { re: /^packages\/(hub|node)\/src\/(main|config)\.ts$|^packages\/hub\/src\/parts\.ts$/i, why: 'how a process starts: bind address, data dir, roots, the binary every worker is, the supervisor\'s limits, auth, vault and plugin wiring' },
  { re: /^packages\/hub\/src\/plugins\//i, why: 'what holds the plugins: their secrets, the hosts they reach, their child processes, what Lysica may read (ADR-017)' },
  { re: /^packages\/plugin-kit\//i, why: 'the contract every plugin is held to, and how to write one (ADR-017)' },
  { re: /^packages\/mcp\/src\/plugins\.ts$/i, why: 'which of the plugins\' tools the supervisor gets' },
  { re: /^packages\/node\/src\/daemon\/reader\.ts$/i, why: 'the hidden session that reads other people\'s words and may do nothing else (ADR-017 §10)' },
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
  { re: /^packages\/terminal\/src\/winstop\.ts$/i, why: 'which processes Fleet ends on Windows, as proctree.ts elsewhere: those of the session\'s own console, and its own process while node-pty holds it (N-14)' },
  { re: /^packages\/terminal\/src\/winnative\.ts$/i, why: 'whose console a close reaches on Windows, and which native code the node loads there: a copy of node-pty\'s for each terminal (N-14)' },
  { re: /^packages\/node\/src\/workdirs\/git\.ts$/i, why: 'which processes Fleet may signal when it ends git, as proctree.ts (endTree, startedBy, stillTheSame: git\'s process group, or on Windows only the exact pids git started), and what git runs with in the owner\'s repositories: no hook script of theirs, none of Fleet\'s or Claude\'s variables (gitEnv, P-3)' },
  { re: /^packages\/node\/src\/workdirs\/worktree-rules\.ts$/i, why: 'the owner\'s rule for what a removal deletes with a session\'s own git worktree: the six rebuildable names (REBUILDABLE, rule (b), ADR-025 decision 1), rebuildable(), and the verdict that keeps or removes it (statusRefusal, worktreeVerdict)' },
  { re: /^packages\/node\/src\/workdirs\/repo-settings\.ts$/i, why: 'which settings a repository may bring for Fleet\'s git to work in it as the owner\'s user, before any folder is trusted (HARMLESS, firstUnlisted; ADR-025 decision 10)' },
  { re: /^packages\/e2e\/tests\/live\.spec\.ts$/i, why: 'the live suite, which spends tokens on the owner\'s account' },
  { re: /^packages\/e2e\/(playwright\.config\.ts|src\/harness\.ts)$/i, why: 'what the e2e suite runs and how it isolates itself from the owner\'s data' },
  { re: /^packages\/e2e\/(experiment\.config\.ts|src\/scenarios\/.*|tests\/(scenarios|false-acts)\.spec\.ts)$/i, why: 'the exam Lysica\'s rules and tools are judged by (the scripted scenarios, how they are judged and counted, what proves that on a real hub, and how often they are played): she does not hold the pen on it, and it starts no real Claude Code' },
  { re: /^packages\/keeper\//i, why: 'fleet-keeper: what code runs as the hub and the nodes, who may release it, and which processes it signals (ADR-006)' },
  { re: /^packages\/(hub|node)\/src\/keeper\//i, why: 'the keeper channel: the release requests and the sockets the keeper hands over (ADR-006)' },
  { re: /^packages\/hub\/src\/fleet\/releases\.ts$/i, why: 'who may release (the owner\'s switch for the supervisor) and the rollout to the nodes (ADR-006)' },
  { re: /^packages\/protocol\/src\/keeper\.ts$/i, why: 'the keeper channel: the release id and ref rules that keep release paths inside the keeper\'s folder and options away from git (ADR-006)' },
];

/** In the lane, but a reviewer checks them as rules: the classifier names them (it does not refuse them). */
export const ATTENTION = [
  { re: /^packages\/node\/src\/daemon\/daemon\.ts$/i, why: 'it hands the hub\'s spawn values (with the API token) to launch.ts, and a reader\'s `sealed` with them, keeps each session\'s MCP config and allowedTools for its next start, wires each start\'s launch, and wires restart.ts (a revive, a handoff) and worktrees.ts (sessions\' own worktrees)' },
  { re: /^packages\/node\/src\/daemon\/restart\.ts$/i, why: 'a revive and a handoff rebuild the supervisor\'s MCP config (with the API token) and allowedTools from what the hub sends now (launch.ts launchExtras), and keep the session\'s browser and vault' },
  { re: /^packages\/node\/src\/daemon\/worktrees\.ts$/i, why: 'it decides when a removed session\'s own git worktree is deleted in the owner\'s repository (after the answer, one repository at a time, never cut short) and which git a stop ends or an update waits for' },
  { re: /^packages\/node\/src\/workdirs\/worktree\.ts$/i, why: 'it deletes sessions\' own git worktrees and their branches in the owner\'s repositories: only clean and merged ones, never by force, never through a link (what may go with one is worktree-rules.ts, owner-only)' },
  { re: /^packages\/node\/src\/resources\/windows\.ts$/i, why: 'on Windows its reading of every process decides which pids workdirs/git.ts ends: windowsStarted (the clock git\'s start is read on) and processLines (a parent that started after its child is not its parent)' },
  { re: /^packages\/node\/src\/daemon\/launch\.ts$/i, why: 'the supervisor\'s MCP config (with the API token) and allowedTools are built here, each start\'s MCP servers, allowed tools and vault token are resolved, and a reader\'s lockdown is kept (`sealed`: no tools, no MCP server, no history; ADR-017 §10, which daemon/reader.ts relies on), and Claude Code\'s own memory is switched off for the supervisor (CLAUDE_CODE_DISABLE_AUTO_MEMORY; A-17, ADR-022)' },
  { re: /^packages\/fake-claude\//i, why: 'the hygiene suite relies on its leftover-process switches' },
  { re: /^packages\/mcp\/src\/client\.ts$/i, why: 'what each supervisor tool sends to the hub' },
  { re: /^packages\/node\/src\/session\/managed-session\.ts$/i, why: 'it writes the MCP config (with the API token) and passes allowedTools to claude' },
  { re: /^packages\/node\/src\/daemon\/(extras|update)\.ts$/i, why: 'the supervisor\'s MCP server (with the API token), and when a node stops its sessions to update' },
  { re: /^packages\/node\/src\/session\/signals\.ts$/i, why: 'when a node may restart under a session (turns, typing) and whether a node release passes its canary' },
  // Decision card LANE-OD, option A: the token's path on the hub and the node, and a reader's lockdown where the node
  // asks for it and keeps to it (the card's full text: `git log --grep "Decision card LANE-OD"`, in the commit that added
  // these entries). The owner strikes an entry when approving the change that adds it; its file then goes to NAMED in
  // tools/ops/autonomy.test.mjs with its count and a "decided: not" reason (or, holding no WIRING word, to the review only).
  { re: /^packages\/hub\/src\/fleet\/keeper\.ts$/i, why: 'it builds Lysica\'s launch (the supervisor\'s API token and her charter) and sends it on her spawn and revive, and through hub.relaunchFor on every handoff of the session lysica/keep.ts isLysica picks' },
  { re: /^packages\/hub\/src\/lysica\/keep\.ts$/i, why: 'isLysica picks the session that keeper.ts hands the supervisor\'s API token to (role supervisor and her name)' },
  { re: /^packages\/hub\/src\/fleet\/hub\.ts$/i, why: 'its handoff spreads relaunchFor\'s launch (the supervisor\'s API token and charter, from keeper.ts) into the node\'s session.handoff' },
  { re: /^packages\/node\/src\/daemon\/saved\.ts$/i, why: 'it writes each resumable session\'s launch extras (its MCP config, the supervisor\'s API token inside) to state.json' },
  { re: /^packages\/node\/src\/daemon\/account-book\.ts$/i, why: 'it asks for a reader\'s lockdown (`sealed`) when it starts one (ADR-017 §10)' },
  { re: /^packages\/node\/src\/daemon\/rpc\.ts$/i, why: 'it refuses every session call but spawn and kill to a reader (`.sealed`): the door that keeps other people\'s words unopened (ADR-017 §10)' },
  { re: /^packages\/node\/src\/session\/note\.ts$/i, why: 'a reader takes no notes of Fleet\'s (`sealed()`): nothing is typed into other people\'s words (ADR-017 §10)' },
  { re: /^packages\/node\/src\/session\/typing\.ts$/i, why: 'it types the text into a reader, whose screen decides nothing from then on (`sealed()`, `given`; ADR-017 §10), and it holds how every key, prompt and answer goes into a session (moved out of managed-session.ts)' },
];

/**
 * The words a line holds when it holds the code ATTENTION is there for: the supervisor's API token, MCP config and
 * allowed tools, a reader's lockdown where it is asked for (`sealed:` with any value but `false`, in any spacing, its key
 * quoted or not: `sealed: true`, `sealed: what === 'reader'`, `"sealed": true`, `["sealed"]: true`; or `sealed` written
 * short in an object, `{ model, sealed }`, or alone on its line; its value on a later line: OPEN) or read (`.sealed`,
 * `s["sealed"]`, `sealed()`), and the names of the functions that carry
 * them into daemon/launch.ts, called, imported or renamed (`import { launchExtras as build }`). A type's field
 * (`sealed?: boolean`, `sealed: boolean`) and `sealed: false` ask for nothing. A word scan: code that does the same
 * under other names is not seen.
 */
export const WIRING = /FLEET_API_TOKEN|apiToken|allowedTools|mcpConfig|(?:\bsealed|["'`]sealed["'`]\s*\]?)\s*:\s*(?!(?:false|boolean)\b)[^\s,;}]|\bsealed\s*[,}]|^\s*sealed\s*$|\.sealed\b|[\w$)\]!.]\[\s*["'`]sealed["'`]\s*\]|\bsealed\(\)|\b(?:launchExtras|resolveLaunch|currentExtras|fleetServer|fleetMcpServer)\b/;

/** A line that ends at `sealed:`, its value on the next line that is not blank, and a value that asks for it (any but `false` or a type). */
const OPEN = /(?:\bsealed|["'`]sealed["'`]\s*\]?)\s*:\s*$/;
const ASKS = /^\s*(?!(?:false|boolean)\b)[^\s,;}]/;

/** Pure: how many of these lines hold WIRING's words, a `sealed:` whose value stands on a later line among them. */
const wiringLines = (lines) => lines.filter((l, i) => WIRING.test(l) || (OPEN.test(l) && ASKS.test(lines.slice(i + 1).find((x) => x.trim()) ?? ''))).length;

/**
 * Pure: `text` with every comment blanked to spaces (line breaks kept, so lines keep their numbers), the comments being
 * what TypeScript's own parser reads as comments: code after a comment's end on the same line stays, a block comment's
 * ` * ` lines go, and strings, templates, regular expressions and JSX text that hold `//` or `/*` are code (in JSX,
 * `<div>// {x}</div>` shows the text `// ` and runs `x`). On a file that parses (every file scanned here typechecks or
 * runs), that is the compiler's own reading. Loads TypeScript on the first call: the classifier itself never calls it.
 */
export function withoutComments(rel, text) {
  const ts = require('typescript');
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true);
  const out = text.split('');
  const blanked = new Set();
  const blank = (ranges) => {
    for (const r of ranges ?? []) {
      if (blanked.has(r.pos)) continue;
      blanked.add(r.pos);
      for (let i = r.pos; i < r.end; i++) if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
    }
  };
  // Every comment is trivia before a token: on the line the trivia starts (trailing ranges) or on a later one (leading
  // ranges), and the tokens are the leaves of the tree. JSX text is a token with no trivia: it starts where the token
  // before it ends, and the compiler reads no comment in it (getTokenPosOfNode: "JsxText cannot actually contain
  // comments"), so it is never scanned for one. The parser's JSDoc nodes sit inside a comment, not between tokens, so
  // they are skipped: the trivia before their host's first token already holds the whole comment.
  const visit = (node) => {
    const children = node.getChildren(sf).filter((c) => c.kind < ts.SyntaxKind.FirstJSDocNode || c.kind > ts.SyntaxKind.LastJSDocNode);
    if (children.length) { for (const child of children) visit(child); return; }
    if (node.kind === ts.SyntaxKind.JsxText) return;
    blank(ts.getTrailingCommentRanges(text, node.pos));
    blank(ts.getLeadingCommentRanges(text, node.pos));
  };
  visit(sf);
  return out.join('');
}

/**
 * Pure: whether the code WIRING finds stays where a list names it (the classifier's tests run it on the repository).
 * `files` are the paths to scan (the caller leaves out tests and what is not source), `text(path)` reads one, and
 * `named` is { [path]: { lines, why } }: the files that hold it on neither list, each with its exact count of such lines
 * and why. A line counts when WIRING matches it with its comments blanked (withoutComments). `wrong` is empty when every
 * file that holds it is owner-only, on ATTENTION, or named with that count.
 * @returns {{ found: Map<string, number>, wrong: string[] }}
 */
export function wiringFindings(files, text, named) {
  const found = new Map();
  for (const rel of files) {
    // Every file is read whole, with no test of its raw text first: a blanked comment becomes spaces, so blanking can
    // make a match (`sealed /* why */: true`, or `sealed // why` alone on its line) that the raw text does not hold.
    const n = wiringLines(withoutComments(rel, text(rel)).split('\n'));
    if (n) found.set(rel, n);
  }
  const listed = (rel) => OWNER_ONLY.some((r) => r.re.test(rel)) || ATTENTION.some((a) => a.re.test(rel));
  // The named entries are NAMED in the classifier's tests: changing one is the owner's, as is a list.
  const repin = 'an owner change: NAMED in tools/ops/autonomy.test.mjs';
  const wrong = [];
  for (const [rel, n] of found) {
    if (listed(rel)) continue;
    if (!Object.hasOwn(named, rel)) wrong.push(`${rel}: ${n} line(s) hold the supervisor's wiring or a reader's lockdown, and no list names it: add it to ATTENTION in tools/ops/autonomy.mjs (an owner change)`);
    else if (named[rel].lines !== n) wrong.push(`${rel}: ${n} line(s) hold the wiring, ${named[rel].lines} when it was named: decide it again (${repin})`);
  }
  for (const [rel, entry] of Object.entries(named)) {
    if (!found.has(rel)) wrong.push(`${rel}: named, but it is gone or holds no such line now: delete its entry (${repin})`);
    else if (listed(rel)) wrong.push(`${rel}: named, and on a list too: delete its entry (${repin})`);
    if (typeof entry.why !== 'string' || entry.why.trim().length < 20) wrong.push(`${rel}: named without a reason`);
  }
  return { found, wrong };
}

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
  'packages/e2e/tests/release-sessions.spec.ts',
  'packages/hub/src/fleet/fleet.test.ts',
  'packages/hub/src/api/handover.test.ts',
  'packages/keeper/src/releases/procs.test.ts',
  'packages/node/src/session/signals.test.ts',
  'packages/node/src/daemon/update.test.ts',
  // The reader's test (ADR-017 §10): it holds the lockdown daemon/launch.ts keeps for it (no tools, no MCP server, no
  // history) and rpc.ts's door, both in the lane; without it held, one lane change could drop the lockdown and its test.
  'packages/node/src/daemon/reader.test.ts',
  // Where the hub listens when nobody says (O-15, TM-3): config.ts and main.ts decide it, both the owner's, and only this test sees it.
  'packages/hub/src/main.test.ts',
];

const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/;

/**
 * Pure: the verdict from what was read.
 * facts = { switchValue: string|null, fastForward: boolean, files: [{ status: 'A'|'M'|'D'|'R…', path, oldPath? }],
 *           lines: number, binary?: string[], gitlinks?: string[], ciGreen: boolean,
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
      if (file.status === 'D' && TEST.test(p)) reasons.push(`${p}: deletes a test`);
    }
  }
  for (const b of f.binary ?? []) reasons.push(`${b}: a binary change, which no diff here can read`);
  if (f.lines > MAX_LINES) reasons.push(`${f.lines} lines change (the lane takes at most ${MAX_LINES}): a change this size gets the owner's eye`);
  if (!f.ciGreen) reasons.push("local CI is not green for HEAD's tree: bash tools/ci-local.sh, then ask again");
  const attention = [...new Set(f.files.flatMap((file) => [file.path, file.oldPath].filter(Boolean)
    .flatMap((p) => ATTENTION.filter((a) => a.re.test(p)).map((a) => `${p}: ${a.why}`))))];
  return { lane: reasons.length ? 'owner' : 'autonomous', reasons: [...new Set(reasons)], attention };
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
  const headPaths = git(['ls-tree', '-r', '-z', '--name-only', 'HEAD']).split('\0').filter(Boolean);
  let ciGreen = false;
  if (ci) { try { execFileSync('bash', [path.join(root, 'tools/ci-local.sh'), '--status', head], { cwd: root, stdio: 'ignore' }); ciGreen = true; } catch { /* not green */ } }
  return { head, facts: { switchValue, fastForward, files, lines, binary, ciGreen, headPaths, gitlinks } };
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
