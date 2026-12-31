// Tests for the autonomous lane's classifier: what it lets through, and every way it sends a change to the owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classify, parseGitlinks, parseNameStatus, parseNumstat, read, wiringFindings, ATTENTION, MAX_LINES } from './autonomy.mjs';
import { read as readRepo, repoFiles } from '../gates/checkout.mjs';
import { isTestFile, SOURCE, UNSCANNED } from '../gates/fca.mjs';

const ok = { switchValue: 'on', fastForward: true, files: [{ status: 'M', path: 'packages/web/src/kit/format.ts' }, { status: 'A', path: 'packages/web/src/kit/more.test.ts' }], lines: 40, ciGreen: true };
const why = (over) => classify({ ...ok, ...over }).reasons.join('\n');

test('a standard change goes through the lane', () => {
  assert.deepEqual(classify(ok), { lane: 'autonomous', reasons: [], attention: [] });
  const att = classify({ ...ok, files: [{ status: 'M', path: 'packages/node/src/daemon/daemon.ts' }] });
  assert.deepEqual([att.lane, att.attention.length], ['autonomous', 1], 'daemon.ts stays in the lane, flagged for the review');
  const moved = classify({ ...ok, files: [{ status: 'R090', path: 'packages/node/src/daemon/supervisor.ts', oldPath: 'packages/node/src/daemon/daemon.ts' }] });
  assert.equal(moved.attention.length, 1, 'a rename away from a flagged file is still flagged');
  assert.equal(classify({ ...ok, files: [{ status: 'M', path: 'packages/node/src/session/managed-session.ts' }] }).attention.length, 1, 'managed-session.ts writes the supervisor\'s MCP config');
});

// LANE is the architecture audit's finding F-2 (the attention list missed daemon/launch.ts), built on the owner's yes;
// it has no roadmap issue, so its criteria are written here:
//   AC-1  a lane change to the node's daemon/launch.ts stays in the lane and reaches review named, with a why that names
//         the API token, allowedTools, a reader's lockdown (`sealed`) and the supervisor's own memory switched off
//         (ADR-022); only that file, not its test, is named.
//   AC-2  every ATTENTION entry names a file that exists, and docs/standards/autonomous-lane.md §2 names each one.
//   AC-3  daemon.ts's why says it hands the token, and a reader's `sealed`, to launch.ts.
//   AC-4  every source file under packages/ with a line whose code (its comments blanked, as TypeScript's parser reads
//         them) holds one of WIRING's words (the supervisor's token, MCP config or allowed tools, a reader's lockdown
//         asked for or read, the calls into daemon/launch.ts) is owner-only, on ATTENTION, or named below with its
//         reason and count: a change that moves that code into a new file fails here until the owner names the file.
//         The check fails each way the lists can drift, shown on made-up files. Code that does the same under other
//         names is not seen (the standard says so).
//   AC-5  the reader's unit test (daemon/reader.test.ts), which holds the lockdown launch.ts keeps and the door rpc.ts
//         keeps, is held: a lane change may add a test beside it, never change or delete it.
//   LANE-OD  the seven files decision card LANE-OD put to the owner join ATTENTION (its option A, built in this change:
//         the owner strikes an entry when approving it), each named for what it holds of the token's path or a reader's
//         lockdown, each its file exactly.
// Each LANE-OD file, and the name docs/standards/autonomous-lane.md §2 gives it.
const LANE_OD = [['packages/hub/src/fleet/keeper.ts', '`fleet/keeper.ts`'], ['packages/hub/src/lysica/keep.ts', '`lysica/keep.ts`'],
  ['packages/hub/src/fleet/hub.ts', '`fleet/hub.ts`'], ['packages/node/src/daemon/saved.ts', '`daemon/saved.ts`'],
  ['packages/node/src/daemon/account-book.ts', '`daemon/account-book.ts`'], ['packages/node/src/daemon/rpc.ts', '`daemon/rpc.ts`'],
  ['packages/node/src/session/note.ts', '`session/note.ts`']];

test('LANE AC-1: a change to the node\'s daemon/launch.ts, which builds the supervisor\'s MCP config and allowedTools and keeps a reader\'s lockdown, stays in the lane and is named for the review', () => {
  const p = 'packages/node/src/daemon/launch.ts';
  const v = classify({ ...ok, files: [{ status: 'M', path: p }] });
  assert.equal(v.lane, 'autonomous', 'flagged, not refused');
  assert.equal(v.attention.length, 1, v.attention.join('\n'));
  assert.ok(v.attention[0].startsWith(`${p}: `), v.attention[0]);
  assert.match(v.attention[0], /API token/, 'the reviewer is told the token is there');
  assert.match(v.attention[0], /allowedTools/, 'and the supervisor\'s allowed tools');
  assert.match(v.attention[0], /`sealed`/, 'and a reader\'s lockdown');
  assert.match(v.attention[0], /reader\.ts relies on/, 'which the owner-only reader.ts counts on');
  assert.match(v.attention[0], /Claude Code's own memory is switched off for the supervisor \(CLAUDE_CODE_DISABLE_AUTO_MEMORY; A-17, ADR-022\)/, 'and that Lysica\'s memory is Fleet\'s alone');
  const split = classify({ ...ok, files: [{ status: 'R080', path: 'packages/node/src/daemon/supervisor-launch.ts', oldPath: p }] });
  assert.ok(split.attention.some((a) => a.startsWith(`${p}: `)), 'code moved out of launch.ts is still flagged');
  assert.deepEqual(classify({ ...ok, files: [{ status: 'M', path: 'packages/node/src/daemon/launch.test.ts' }] }).attention, [], 'the entry is launch.ts exactly, as its siblings are their files');
});

test('LANE AC-2, AC-3: every attention entry names a file that exists and is in the standard, and daemon.ts\'s says it hands the token and a reader\'s `sealed` to launch.ts', () => {
  // Each sample, and the name docs/standards/autonomous-lane.md gives it.
  const samples = [['packages/node/src/daemon/daemon.ts', '`daemon/daemon.ts`'], ['packages/node/src/daemon/launch.ts', '`daemon/launch.ts`'],
    ['packages/fake-claude/src/index.ts', 'fake-claude'], ['packages/mcp/src/client.ts', '`client.ts`'],
    ['packages/node/src/session/managed-session.ts', '`session/managed-session.ts`'], ['packages/node/src/session/typing.ts', '`session/typing.ts`'], ['packages/node/src/daemon/extras.ts', '`daemon/extras.ts`'],
    ['packages/node/src/daemon/update.ts', '`daemon/update.ts`'], ['packages/node/src/session/signals.ts', '`session/signals.ts`'],
    ['packages/node/src/daemon/restart.ts', '`daemon/restart.ts`'], ['packages/node/src/daemon/worktrees.ts', '`daemon/worktrees.ts`'],
    ['packages/node/src/workdirs/worktree.ts', '`workdirs/worktree.ts`'], ['packages/node/src/resources/windows.ts', '`resources/windows.ts`'],
    ...LANE_OD];
  const files = new Set(repoFiles());
  for (const [p] of samples) {
    // A renamed or deleted file leaves its entry naming nothing, and the file it became on no list.
    assert.ok(files.has(p), `${p}: an ATTENTION sample names no file; move the entry with the file`);
    const v = classify({ ...ok, files: [{ status: 'M', path: p }] });
    assert.ok(v.lane === 'autonomous' && v.attention.length === 1 && v.attention[0].startsWith(`${p}: `), `${p}: ${JSON.stringify(v)}`);
  }
  // With the line above, every entry names at least one file that exists.
  for (const a of ATTENTION) assert.ok(samples.some(([p]) => a.re.test(p)), `${a.re} has a sample path here`);
  const lane = readRepo('docs/standards/autonomous-lane.md');
  const rule = lane.slice(lane.indexOf('**In the lane, but the reviewer checks them as rules'), lane.indexOf('\n- **', lane.indexOf('**In the lane, but the reviewer checks them as rules')));
  assert.ok(rule.length > 100, 'the standard still has the rule');
  for (const [p, name] of samples) assert.ok(rule.includes(name), `the standard's rule names ${name} (${p})`);
  const daemon = classify({ ...ok, files: [{ status: 'M', path: 'packages/node/src/daemon/daemon.ts' }] }).attention[0];
  assert.match(daemon, /API token\) to launch\.ts/, 'daemon.ts passes the token on; launch.ts builds the config');
  assert.match(daemon, /`sealed`/, 'and a reader\'s lockdown with it');
});

test('LANE AC-5: the reader\'s test, which holds the lockdown launch.ts and rpc.ts keep in the lane, is held', () => {
  const t = 'packages/node/src/daemon/reader.test.ts';
  assert.ok(new Set(repoFiles()).has(t), `${t} exists`);
  for (const status of ['M', 'D']) assert.match(why({ files: [{ status, path: t }] }), /packages\/node\/src\/daemon\/reader\.test\.ts: an existing test that holds the rules/, status);
  assert.equal(classify({ ...ok, files: [{ status: 'A', path: 'packages/node/src/daemon/reader-more.test.ts' }] }).lane, 'autonomous', 'a new test beside it stays in the lane');
});

test('O-15: the test that holds where the hub listens is held, as the files that decide it are', () => {
  const t = 'packages/hub/src/main.test.ts';
  assert.ok(new Set(repoFiles()).has(t), `${t} exists`);
  for (const status of ['M', 'D']) assert.match(why({ files: [{ status, path: t }] }), /packages\/hub\/src\/main\.test\.ts: an existing test that holds the rules/, status);
});

test('LANE-OD: a lane change to the token\'s path on the hub or the node, or to where a reader\'s lockdown is asked for or kept, is named for the review with what it holds', () => {
  const why = (p) => {
    const v = classify({ ...ok, files: [{ status: 'M', path: p }] });
    assert.ok(v.lane === 'autonomous' && v.attention.length === 1 && v.attention[0].startsWith(`${p}: `), `${p}: ${JSON.stringify(v)}`);
    return v.attention[0];
  };
  const keeper = why('packages/hub/src/fleet/keeper.ts');
  assert.match(keeper, /builds Lysica's launch \(the supervisor's API token and her charter\)/, 'keeper.ts builds the token-bearing launch');
  assert.match(keeper, /sends it on her spawn and revive, and through hub\.relaunchFor on every handoff of the session lysica\/keep\.ts isLysica picks/, 'and sends it on each way it leaves the hub');
  assert.match(why('packages/hub/src/lysica/keep.ts'), /isLysica picks the session that keeper\.ts hands the supervisor's API token to/, 'who gets the token');
  assert.match(why('packages/hub/src/fleet/hub.ts'), /handoff spreads relaunchFor's launch \(the supervisor's API token/, 'where the hub sends it');
  assert.match(why('packages/node/src/daemon/saved.ts'), /MCP config, the supervisor's API token inside\) to state\.json/, 'where the node writes it down');
  assert.match(why('packages/node/src/daemon/account-book.ts'), /asks for a reader's lockdown \(`sealed`\)/, 'where a reader is sealed');
  assert.match(why('packages/node/src/daemon/rpc.ts'), /refuses every session call but spawn and kill to a reader \(`\.sealed`\)/, 'the reader\'s door');
  assert.match(why('packages/node/src/session/note.ts'), /a reader takes no notes of Fleet's \(`sealed\(\)`\)/, 'no notes into a reader');
  for (const [p] of LANE_OD) {
    const t = p.replace(/\.ts$/, '.test.ts');
    assert.deepEqual(classify({ ...ok, files: [{ status: 'M', path: t }] }).attention, [], `${t}: each entry is its file exactly`);
  }
});

test('N-7: a lane change to the revive and handoff, or to what deletes sessions\' worktrees, is named for the review with what it holds; the owner\'s rule for what a removal deletes, and which processes ending git signals, are the owner\'s', () => {
  const why = (p) => {
    const v = classify({ ...ok, files: [{ status: 'M', path: p }] });
    assert.ok(v.lane === 'autonomous' && v.attention.length === 1 && v.attention[0].startsWith(`${p}: `), `${p}: ${JSON.stringify(v)}`);
    return v.attention[0];
  };
  const owners = (p) => {
    const v = classify({ ...ok, files: [{ status: 'M', path: p }] });
    assert.ok(v.lane === 'owner' && v.reasons.length === 1 && v.reasons[0].startsWith(`${p}: `), `${p}: ${JSON.stringify(v)}`);
    return v.reasons[0];
  };
  const restart = why('packages/node/src/daemon/restart.ts');
  assert.match(restart, /revive and a handoff/, 'the two restarts');
  assert.match(restart, /MCP config \(with the API token\) and allowedTools/, 'rebuild the token\'s MCP config and the allowed tools');
  assert.match(why('packages/node/src/daemon/worktrees.ts'), /deleted in the owner's repository/, 'when a worktree goes');
  const worktree = why('packages/node/src/workdirs/worktree.ts');
  assert.match(worktree, /deletes sessions' own git worktrees and their branches in the owner's repositories/, 'what it deletes');
  assert.match(worktree, /never by force, never through a link/, 'and the rule it keeps');
  assert.match(worktree, /what may go with one is worktree-rules\.ts, owner-only/, 'and where the rule it deletes by lives');
  // Which processes Fleet may signal is the owner's, as proctree.ts is: git.ts's endTree, startedBy and stillTheSame.
  const git = owners('packages/node/src/workdirs/git.ts');
  assert.match(git, /which processes Fleet may signal when it ends git, as proctree\.ts/, 'the processes it ends');
  assert.match(git, /endTree, startedBy, stillTheSame: .*on Windows only the exact pids git started/, 'and on Windows only its own');
  assert.match(git, /no hook script of theirs, none of Fleet's or Claude's variables \(gitEnv, P-3\)/, 'and what git runs with');
  // Rule (b), the owner's: the six names, and the verdict that decides what goes.
  const rules = owners('packages/node/src/workdirs/worktree-rules.ts');
  assert.match(rules, /the six rebuildable names \(REBUILDABLE, rule \(b\), ADR-025 decision 1\), rebuildable\(\)/, 'the owner\'s six names');
  assert.match(rules, /statusRefusal, worktreeVerdict/, 'and the verdict');
  assert.match(why('packages/node/src/resources/windows.ts'), /decides which pids workdirs\/git\.ts ends: windowsStarted .* and processLines \(a parent that started after its child is not its parent\)/, 'what decides git\'s pids on Windows');
  assert.match(why('packages/node/src/daemon/daemon.ts'), /wires restart\.ts .* and worktrees\.ts/, 'daemon.ts says where the revive and the worktrees went');
  for (const p of ['packages/node/src/daemon/restart.test.ts', 'packages/node/src/workdirs/worktree.test.ts', 'packages/node/src/workdirs/git.test.ts', 'packages/node/src/daemon/worktrees.test.ts',
    'packages/node/src/workdirs/worktree-rules.test.ts', 'packages/node/src/workdirs/worktree-removal.test.ts', 'packages/node/src/resources/adapters.test.ts']) {
    assert.deepEqual(classify({ ...ok, files: [{ status: 'M', path: p }] }), { lane: 'autonomous', reasons: [], attention: [] }, `${p}: each entry is its file exactly`);
  }
  // The standard names the three owner-only files in its list of the paths the lane must not change.
  const lane = readRepo('docs/standards/autonomous-lane.md');
  const start = lane.indexOf('**No path the lane must not change**');
  const held = lane.slice(start, lane.indexOf('\n- **', start));
  assert.ok(start >= 0 && held.length > 100, 'the standard still has the rule');
  assert.match(owners('packages/node/src/workdirs/repo-settings.ts'), /which settings a repository may bring for Fleet's git/, 'what git may be told by a repository it works in');
  for (const name of ['`workdirs/git.ts`', '`workdirs/worktree-rules.ts`', '`workdirs/repo-settings.ts`']) assert.ok(held.includes(name), `the standard's owner-only rule names ${name}`);
});

// LANE AC-4. WIRING (tools/ops/autonomy.mjs) holds the words; what the scan reads is every source file under packages/
// that is not a test or test support, as the gates tell them apart.
const scanned = (rel) => rel.startsWith('packages/') && SOURCE.test(rel) && !UNSCANNED.test(rel) && !rel.endsWith('.d.ts') && !isTestFile(rel);
// Files that hold it but are on neither list, each with how many of its lines do: one more, one fewer, or the file gone
// fails until the owner looks again.
const NAMED = {
  'packages/protocol/src/messages.ts': { lines: 2, why: 'the wire shape of spawn and revive: it lets a token travel to a node, and never picks the session that gets one' },
  'packages/node/src/session/launch.ts': { lines: 4, why: 'types only: the shapes daemon/launch.ts fills and managed-session.ts reads (a build moved here changes its count)' },
  'packages/embed/src/fake-worker.ts': { lines: 1, why: 'test support named as source (architecture audit F-6): the secrets a worker must never be handed' },
};

test('LANE AC-4: every source file holding WIRING\'s words for the supervisor\'s token, MCP config or allowed tools, or a reader\'s lockdown asked for or read, is the owner\'s, named for the review, or named here with its reason', () => {
  const { found, wrong } = wiringFindings(repoFiles().filter(scanned), readRepo, NAMED);
  // The files it must find: three of the first list, and LANE-OD's four that hold the words (keep.ts, hub.ts and saved.ts
  // hold none: their attention lines are the only check on them).
  for (const p of ['packages/node/src/daemon/launch.ts', 'packages/node/src/daemon/daemon.ts', 'packages/node/src/session/managed-session.ts',
    'packages/hub/src/fleet/keeper.ts', 'packages/node/src/daemon/account-book.ts', 'packages/node/src/daemon/rpc.ts', 'packages/node/src/session/note.ts']) assert.ok(found.has(p), `the scan finds ${p}`);
  assert.deepEqual(wrong, []);
});

test('LANE AC-4: the scan fails each way the lists can drift, on made-up files, and holds when they do not', () => {
  const reason = 'a reason long enough to count as one';
  const A = 'packages/x/src/a.ts';
  const named = { [A]: { lines: 1, why: reason } };
  // What is wrong, in one text, for these files (path -> contents) and these named entries.
  const run = (files, entries = named) => wiringFindings(Object.keys(files).filter(scanned), (rel) => files[rel], entries).wrong.join('\n');
  const base = { 'packages/node/src/daemon/launch.ts': 'const x = launchExtras(p, cmd);\n', [A]: 'export const t = { apiToken };\n' };
  assert.equal(run(base), '', 'a listed file, and a named one with its count');
  // An unlisted file that takes over the call into launch.ts (the split of daemon.ts the audit plans).
  assert.match(run({ ...base, 'packages/node/src/daemon/session-book.ts': 'return launchExtras(p, mcpCommand());\n' }),
    /^packages\/node\/src\/daemon\/session-book\.ts: 1 line\(s\) hold .* no list names it/m);
  // A reader's lockdown read and enforced in a file no list names.
  assert.match(run({ ...base, 'packages/node/src/daemon/gate2.ts': 'if (s.sealed) throw new Error("no");\nif (g.sealed()) return;\n' }), /^packages\/node\/src\/daemon\/gate2\.ts: 2 line\(s\)/m);
  // A reader's lockdown asked for in any spacing, or written short in an object, counts; a type's field, and a lockdown
  // not asked for, do not.
  const asked = ['x = { model, sealed:true };', 'const o = { sealed : true };', 'return { model, sealed };', 'const r = { sealed, model };'].join('\n');
  assert.match(run({ ...base, 'packages/node/src/daemon/reader-book.ts': `${asked}\n` }), /^packages\/node\/src\/daemon\/reader-book\.ts: 4 line\(s\) hold .* no list names it/m);
  // Each also counts alone: asked for with any value but false (a test, `!0`), with its key quoted, written short alone
  // on its line, or with a comment between the key and its value (which only reading every file whole sees).
  for (const one of ["return this.host.spawn({ ...o, sealed: kind === 'reader' });", 'const s = { sealed: !0 };', 'const j = { "sealed": true };',
    "const k = { 'sealed' : true };", 'const m = {\n  model,\n  sealed\n};', 'const c = { sealed /* the reader */: true };', 'const d = {\n  sealed // the reader\n};',
    // Its value on a later line (a comment or a blank line between), its key computed, and read by its name in brackets.
    "const e = {\n  sealed:\n    kind === 'reader',\n};", 'const f = {\n  "sealed": // the reader\n\n    true };', 'const h = { ["sealed"]: true };',
    'if (s["sealed"]) return;', "if (g?.['sealed']) return;"]) {
    assert.match(run({ ...base, 'packages/node/src/daemon/reader-book.ts': `${one}\n` }), /^packages\/node\/src\/daemon\/reader-book\.ts: 1 line\(s\) hold .* no list names it/m, one);
  }
  assert.equal(run({ ...base, 'packages/node/src/daemon/shape.ts': 'interface O { sealed?: boolean; model: string }\ntype P = { sealed: boolean };\nconst q = { sealed: false };\ntype Q = { sealed: boolean | undefined };\nconst w = { "sealed": false };\nconst v = {\n  sealed:\n    false,\n};\ntype R = {\n  sealed:\n    boolean;\n};\nconst names = ["sealed"];\n' }), '', 'a type\'s field and a lockdown not asked for');
  // A carrier into launch.ts imported under another name: the import line counts, whatever the call is named after.
  assert.match(run({ ...base, 'packages/node/src/daemon/session-book.ts': "import { launchExtras as build } from './launch.ts';\nconst x = build(p, cmd);\n" }),
    /^packages\/node\/src\/daemon\/session-book\.ts: 1 line\(s\) hold .* no list names it/m, 'an import under another name');
  // Re-pinning a named file is the owner's, and each message about an entry says so.
  const repin = /\(an owner change: NAMED in tools\/ops\/autonomy\.test\.mjs\)$/m;
  const recount = run({ ...base, [A]: 'export const t = { apiToken };\nconst c = { mcpConfig };\n' });
  assert.match(recount, /^packages\/x\/src\/a\.ts: 2 line\(s\) hold the wiring, 1 when it was named/m, 'a changed count');
  assert.match(recount, repin, 'a changed count names the owner change');
  const gone = run(base, { ...named, 'packages/x/src/gone.ts': { lines: 1, why: reason } });
  assert.match(gone, /^packages\/x\/src\/gone\.ts: named, but it is gone or holds no such line/m, 'an entry with no hits');
  assert.match(gone, repin, 'and names the owner change');
  const twice = run(base, { ...named, 'packages/node/src/daemon/launch.ts': { lines: 1, why: reason } });
  assert.match(twice, /^packages\/node\/src\/daemon\/launch\.ts: named, and on a list too/m, 'an entry also on a list');
  assert.match(twice, repin, 'and names the owner change');
  assert.match(run(base, { [A]: { lines: 1, why: 'short' } }), /^packages\/x\/src\/a\.ts: named without a reason/m);
  // Comments name the words without holding the code, whole lines or after code; a generator method that holds them is
  // code. A comment is what TypeScript's parser reads as one.
  const commented = ['export const t = { apiToken };', '// passes the apiToken on', '/* mcpConfig */', '/**', '   * allowedTools and `sealed: true`',
    '   */ // apiToken', 'const y = 1; // apiToken', 'const z = 2; /* launchExtras(p) */', ''].join('\n');
  assert.equal(run({ ...base, [A]: commented }), '', 'comments do not count');
  assert.match(run({ ...base, [A]: `${commented}class K {\n  *gen() { yield launchExtras(p); }\n}\n` }), /a\.ts: 2 line\(s\)/);
  // Code after a comment's end on its line (a `//` inside a JSDoc comment included), a line that opens with `*` outside a
  // comment, and code after a string, regular expression or template that holds `//` or `/*` are code: each is one more
  // line than the one named.
  const code = ['/* revive */ const extras = launchExtras(p, mcpCommand());', '/* a comment\n   that ends here */ s.relaunchWith(launchExtras(p, mcpCommand()));',
    "/** @type {string[]} */ const allowedTools = ['mcp__fleet'];", '/** @type {X} // a note */ const apiToken = 1;', 'const n = base\n  * (g.sealed() ? 0 : 1);', '/* x */ launchExtras(p);',
    "const glob = 'src/**/*.ts';\nlaunchExtras(p);", 'const re = /[/*]/;\nlaunchExtras(p);', "const u = 'http://x'; launchExtras(p);", 'const tpl = `/* ${apiToken} */`;'];
  for (const c of code) assert.match(run({ ...base, [A]: `${commented}${c}\n` }), /^packages\/x\/src\/a\.ts: 2 line\(s\) hold the wiring, 1 when it was named/m, c);
  // In JSX (.tsx, and .js or .mjs, which TypeScript reads with JSX on), `//` or `/*` in an element's text is text the
  // page shows, not a comment: the expression after it on its line is code. A comment inside braces is a comment.
  const X = 'packages/x/src/a.tsx';
  const jsx = (body, file = X) => run({ ...base, [file]: body }, { ...named, [file]: { lines: 1, why: reason } });
  for (const c of ['const e = <div>// {launchExtras(p, c)}</div>;', 'const e = <p>/* x */ {apiToken}</p>;', 'const e = (\n  <div>\n// {launchExtras(p)}\n  </div>\n);',
    'const e = <div>/* {a} */ {apiToken}</div>;']) {
    assert.match(jsx(`const t = { apiToken };\n${c}\n`), /^packages\/x\/src\/a\.tsx: 2 line\(s\) hold the wiring, 1 when it was named/m, c);
  }
  assert.match(jsx('const t = { apiToken };\nconst e = <div>// {launchExtras(p, c)}</div>;\n', 'packages/x/src/a.mjs'), /^packages\/x\/src\/a\.mjs: 2 line\(s\)/m, 'a .mjs file reads JSX too');
  assert.equal(jsx('const t = { apiToken };\nconst e = <div>{/* apiToken */ x}</div>; // launchExtras(p)\n'), '', 'a comment in braces, and one after the element, are comments');
  // Tests and test support, build output, declarations and what is not source are not read.
  const unread = ['packages/node/src/daemon/x.test.ts', 'packages/node/src/daemon/x.testkit.ts', 'packages/e2e/tests/a.ts', 'packages/node/fixtures/b.ts',
    'packages/node/node_modules/y/index.js', 'packages/node/dist/z.js', 'packages/node/src/types.d.ts', 'packages/node/README.md', 'tools/ops/x.mjs'];
  assert.equal(run({ ...base, ...Object.fromEntries(unread.map((p) => [p, 'launchExtras(p, c); apiToken\n'])) }), '', unread.join(', '));
});

test('the switch, the fast-forward and local CI each close it', () => {
  assert.match(why({ switchValue: null }), /switched off/);
  assert.match(why({ switchValue: 'On' }), /switched off/);
  assert.match(why({ fastForward: false }), /fast-forward/);
  assert.match(why({ ciGreen: false }), /local CI/);
  assert.match(why({ files: [] }), /nothing to push/);
  assert.match(why({ lines: MAX_LINES + 1 }), /lines change/);
});

test('the rules, dependencies and the code that holds the scope rules are the owner\'s', () => {
  for (const p of ['packages/hub/src/api/accounts.ts', 'packages/hub/src/api/server.ts', '.gitattributes', 'packages/e2e/playwright.config.ts', 'packages/e2e/src/harness.ts', 'packages/terminal/src/proctree.ts', 'packages/terminal/src/winstop.ts', 'packages/terminal/src/winnative.ts', 'CLAUDE.md', 'packages/web/CLAUDE.md', '.claude/settings.json', '.github/workflows/ci.yml', 'tools/gates/fca.mjs', 'tools/ops/autonomy.mjs', 'docs/standards/architecture.md', 'docs/vision.md', 'docs/decisions/ADR-001-x.md', 'docs/rfcs/001-fleet.md', 'docs/rfcs/002-x.md', 'docs/research/x.md', 'docs/rfcs/001-FLEET.md', 'package.json', 'packages/hub/package.json', 'package-lock.json', 'packages/hub/src/auth/auth.ts', 'packages/hub/src/rules/arbitration.ts', 'packages/claude/src/launch.ts', 'packages/node/src/accounts/dirs.ts', 'packages/mcp/src/tools.ts', 'packages/e2e/tests/live.spec.ts',
    'packages/keeper/src/run/hub-keeper.ts', 'packages/keeper/src/releases/procs.ts', 'packages/hub/src/keeper/channel.ts', 'packages/node/src/keeper/channel.ts', 'packages/hub/src/fleet/releases.ts', 'packages/protocol/src/keeper.ts', 'packages/e2e/src/repo.ts',
    'packages/hub/src/main.ts', 'packages/hub/src/config.ts', 'packages/hub/src/parts.ts', 'packages/node/src/main.ts', 'packages/node/src/config.ts', 'packages/hub/src/plugins/child.ts', 'packages/hub/src/plugins/host.ts', 'packages/plugin-kit/src/limits.ts', 'packages/plugin-kit/README.md', 'packages/mcp/src/plugins.ts', 'packages/node/src/daemon/reader.ts',
    'packages/node/src/workdirs/git.ts', 'packages/node/src/workdirs/worktree-rules.ts', 'packages/node/src/workdirs/repo-settings.ts',
    'packages/hub/src/standing-rules/rules.ts', 'packages/hub/src/standing-rules/desk.ts', 'packages/hub/src/rule-ports.ts', 'packages/protocol/src/rules.ts', 'packages/mcp/src/rules.ts']) {
    assert.equal(classify({ ...ok, files: [{ status: 'M', path: p }] }).lane, 'owner', p);
  }
  for (const p of ['packages/node/src/daemon/extras.ts', 'packages/node/src/daemon/update.ts', 'packages/node/src/session/signals.ts']) {
    const v = classify({ ...ok, files: [{ status: 'M', path: p }] });
    assert.ok(v.lane === 'autonomous' && v.attention.some((a) => a.includes(p)), `${p} is named for the reviewer`);
  }
  assert.equal(classify({ ...ok, files: [{ status: 'R100', path: 'packages/web/src/x.ts', oldPath: 'tools/x.mjs' }] }).lane, 'owner', 'a rename out of tools/ is a change to tools/');
});

// How a process starts, as it is read out of the environment: where it listens, where its data is, in which folders and with which program
// sessions run, what a node proves itself with, and what the supervisor may. A change that moves the reading of one takes its list with it.
// Not among them: FLEET_HUB_URL, which daemon/extras.ts reads out of the supervisor's MCP config too, and the node's own two caps, which
// resources/rules.ts reads in the lane. A word scan, as WIRING's: one read under another name (`const { FLEET_ROOTS } = env`) is not seen.
const STARTS = ['HUB_HOST', 'HUB_DATA', 'NODE_DATA', 'ROOTS', 'CLAUDE_BIN', 'NODE_TOKEN', 'ALLOWED_PERMISSION_MODES', 'SUPERVISOR_GATE', 'SUPERVISOR_MAX_WORKERS', 'SUPERVISOR_STARTS_PER_HOUR', 'SUPERVISOR_STUDIO_PER_DAY'].map((s) => `FLEET_${s}`);
/** Read by its name (`env.X`, `env?.X`) or named to a reader (`env['X']`, `numberEnv(env, 'X', …)`); a word of a comment or a message is neither. */
const readsSetting = (text, name) => new RegExp(String.raw`\benv\??\.${name}\b|(["'\`])${name}\1`).test(text);
/** Those of the files that read one and that an agent may push unasked. */
const startsUnheld = (files, text) => files.filter((f) => STARTS.some((s) => readsSetting(text(f), s)) && classify({ ...ok, files: [{ status: 'M', path: f }] }).lane !== 'owner');

test('AUTO-USAGE: where a process reads how it starts is the owner\'s, in whichever file that is', () => {
  const files = repoFiles().filter(scanned);
  assert.deepEqual(startsUnheld(files, readRepo), [], 'add the file to OWNER_ONLY and to docs/standards/autonomous-lane.md §2');
  for (const s of STARTS) assert.ok(files.some((f) => readsSetting(readRepo(f), s)), `${s} is read nowhere: take it off this list, or name what it is called now`);
  const moved = (text, file = 'packages/node/src/daemon/settings.ts') => startsUnheld([file], () => text).length;
  for (const t of ['env.FLEET_ROOTS ?? os.homedir()', 'process.env?.FLEET_CLAUDE_BIN', "env['FLEET_NODE_DATA']", "numberEnv(env, 'FLEET_SUPERVISOR_MAX_WORKERS', rule, say)"]) assert.equal(moved(t), 1, t);
  for (const t of ['// FLEET_ROOTS typed anew', 'throw new Error(`set FLEET_CLAUDE_BIN${hint}`)', 'env.FLEET_ROOTS_SEEN']) assert.equal(moved(t), 0, t);
  assert.equal(moved('env.FLEET_ROOTS', 'packages/node/src/main.ts'), 0, 'a file of the owner\'s may');
});

test('A-9 AC-2, V-5: the scripted scenarios, how they are judged, counted and repeated, their spec and the one that proves the judging on a real hub are the owner\'s; another e2e spec is not', () => {
  for (const p of ['experiment.config.ts', 'src/scenarios/scripted.ts', 'src/scenarios/report.ts', 'src/scenarios/README.md', 'tests/scenarios.spec.ts', 'tests/false-acts.spec.ts']) {
    assert.ok(repoFiles().includes(`packages/e2e/${p}`), `${p} exists`);
    assert.match(why({ files: [{ status: 'M', path: `packages/e2e/${p}` }] }), /she does not hold the pen on it/, p);
  }
  assert.match(readRepo('docs/standards/autonomous-lane.md'), /the scripted scenarios \(`src\/scenarios\/`/);
  assert.equal(classify({ ...ok, files: [{ status: 'A', path: 'packages/e2e/tests/scenarios-more.spec.ts' }] }).lane, 'autonomous');
});

test('held tests may gain a sibling but not change; no test is deleted', () => {
  assert.equal(classify({ ...ok, files: [{ status: 'M', path: 'packages/e2e/tests/hygiene.spec.ts' }] }).lane, 'owner');
  assert.equal(classify({ ...ok, files: [{ status: 'A', path: 'packages/e2e/tests/hygiene-more.spec.ts' }] }).lane, 'autonomous');
  assert.equal(classify({ ...ok, files: [{ status: 'D', path: 'packages/web/src/kit/kit.test.ts' }] }).lane, 'owner');
});

test('git output is parsed exactly: renames, odd names, binary changes', () => {
  assert.deepEqual(parseNameStatus('M\0a b.ts\0R090\0old/x.ts\0new/x.ts\0A\0.claude/rules/é.md\0'), [
    { status: 'M', path: 'a b.ts' }, { status: 'R090', path: 'new/x.ts', oldPath: 'old/x.ts' }, { status: 'A', path: '.claude/rules/é.md' },
  ]);
  assert.deepEqual(parseNumstat('3\t1\ta.ts\0-\t-\tshot.png\0' + '2\t2\t\0old.ts\0new.ts\0'), { lines: 8, binary: ['shot.png'] });
  assert.deepEqual(parseNumstat('1\t0\t\tz\0' + '3000\t0\tbig.ts\0-\t-\tbig.png\0'), { lines: 3001, binary: ['big.png'] }, 'a name that starts with a tab is a name, not a rename');
  assert.throws(() => parseNumstat('garbage\0'), /unreadable numstat/);
});

function repo(setup) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-autonomy-test-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  g('init', '-q', '-b', 'main'); g('config', 'user.name', 't'); g('config', 'user.email', 't@example.com');
  put('packages/web/src/a.ts', 'a\n');
  g('add', '.'); g('commit', '-q', '-m', 'base');
  const base = g('rev-parse', 'HEAD').trim();
  setup(put, g);
  g('add', '-A'); g('commit', '-q', '-m', 'change');
  try { return classify(read(dir, { base, switchValue: 'on', ci: false }).facts).reasons.filter((r) => !/local CI/.test(r)); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('read: a plain change in the lane reads clean', () => {
  assert.deepEqual(repo((put) => put('packages/web/src/a.ts', 'a\nb\n')), []);
});

test('read: a non-ASCII name under .claude/ is still seen', () => {
  assert.ok(repo((put) => put('.claude/rules/é.md', 'x\n')).some((r) => r.startsWith('.claude/rules/é.md')));
});

test('read: a .gitattributes that hides a diff is refused, and so is what it hides', () => {
  const reasons = repo((put) => { put('.gitattributes', '*.ts -diff\n'); put('packages/web/src/a.ts', 'x\n'.repeat(2000)); });
  assert.ok(reasons.some((r) => r.startsWith('.gitattributes')), reasons.join('\n'));
  assert.ok(reasons.some((r) => /binary change/.test(r)), reasons.join('\n'));
});

test('read: case does not hide an owner-only path', () => {
  assert.ok(repo((put) => put('packages/web/claude.md', 'x\n')).some((r) => r.startsWith('packages/web/claude.md')));
});

test('names the owner\'s disk would fold onto another file go to the owner', () => {
  const one = (p, status = 'A', basePaths = []) => classify({ ...ok, files: [{ status, path: p }], basePaths }).reasons.join('\n');
  assert.match(one('packages/e2e/tests/Hygiene.spec.ts'), /holds the rules/, 'another spelling of a held test');
  assert.match(one('toolſ/gates/run-gates.mjs'), /outside plain ASCII/, 'a homoglyph of tools/');
  const tree = (status, p, headPaths) => classify({ ...ok, files: [{ status, path: p }], headPaths }).reasons.join('\n');
  assert.match(tree('A', 'packages/web/src/Kit.ts', ['packages/web/src/kit.ts', 'packages/web/src/Kit.ts']), /only in case/, 'an added twin');
  assert.match(tree('R100', 'packages/WEB/src/kit.ts', ['packages/web/src/kit.ts', 'packages/WEB/src/kit.ts']), /packages\/WEB.*only in case/, 'a rename into a twin folder');
  assert.equal(tree('A', 'packages/web/src/app.ts', ['packages/web/src/app.ts']), '', 'an added file with one spelling in the tree: fine');
  assert.equal(tree('A', 'packages/web/src/new.ts', ['packages/web/src/kit.ts', 'packages/web/src/new.ts']), '', 'a plain new file is fine');
});

test('submodules: .gitmodules and gitlinks go to the owner', () => {
  assert.deepEqual(parseGitlinks(':000000 160000 0000000 abcdef0 A\0packages/web/vendored\0:100644 100644 1111111 2222222 M\0a.ts\0:160000 160000 a b R100\0x\0y\0'), ['packages/web/vendored', 'y']);
  assert.match(classify({ ...ok, gitlinks: ['packages/web/vendored'] }).reasons.join('\n'), /submodule/);
  assert.throws(() => parseGitlinks('garbage\0'), /unreadable raw/);
  assert.equal(classify({ ...ok, files: [{ status: 'A', path: '.gitmodules' }] }).lane, 'owner');
});

test('read: a replace ref cannot hide a change', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-autonomy-test-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    g('init', '-q', '-b', 'main'); g('config', 'user.name', 't'); g('config', 'user.email', 't@example.com');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n'); g('add', '.'); g('commit', '-q', '-m', 'base');
    const base = g('rev-parse', 'HEAD').trim();
    fs.mkdirSync(path.join(dir, 'tools')); fs.writeFileSync(path.join(dir, 'tools/x.mjs'), 'x\n'); g('add', '.'); g('commit', '-q', '-m', 'sneak');
    // Replace the new tree with the base's: a plain `git diff` would now show nothing.
    g('replace', '-f', g('rev-parse', 'HEAD^{tree}').trim(), g('rev-parse', 'HEAD~1^{tree}').trim());
    const reasons = classify(read(dir, { base, switchValue: 'on', ci: false }).facts).reasons;
    assert.ok(reasons.some((r) => r.startsWith('tools/x.mjs')), reasons.join('\n'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

/** A throwaway repo with a base commit, the change built by `setup` (which may use plumbing), and its reasons. */
function plumbed(setup) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-autonomy-test-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    g('init', '-q', '-b', 'main'); g('config', 'user.name', 't'); g('config', 'user.email', 't@example.com');
    fs.mkdirSync(path.join(dir, 'packages/web/src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'packages/web/src/app.ts'), 'a\n'); g('add', '.'); g('commit', '-q', '-m', 'base');
    const base = g('rev-parse', 'HEAD').trim();
    setup(g, dir);
    g('commit', '-q', '-m', 'change');
    return classify(read(dir, { base, switchValue: 'on', ci: false }).facts).reasons.filter((r) => !/local CI/.test(r));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('read: a case twin and a submodule in a real repository go to the owner; a case-only rename does not', () => {
  const blob = (g) => g('rev-parse', 'HEAD:packages/web/src/app.ts').trim();
  const twin = plumbed((g) => g('update-index', '--add', '--cacheinfo', `100644,${blob(g)},packages/web/src/App.ts`));
  assert.ok(twin.some((r) => /only in case/.test(r)), twin.join('\n'));
  const sub = plumbed((g) => g('update-index', '--add', '--cacheinfo', `160000,${blob(g).replace(/./, 'a')},packages/web/vendored`));
  assert.ok(sub.some((r) => /submodule/.test(r)), sub.join('\n'));
  const rename = plumbed((g) => g('mv', 'packages/web/src/app.ts', 'packages/web/src/App.ts'));
  assert.deepEqual(rename, [], 'a case-only rename leaves one spelling');
});
