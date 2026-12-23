// The checks of the threat model (docs/standards/threat-model.md, task O-1), read against the files it cites: every
// code anchor is in its file, every test title is a test of that file that runs, every decision is an accepted ADR that
// says who accepted it and holds the parts and the words it names (each quote once), none of them open, a task its
// Status leaves open, under Context or an alternative rejected, or left to this document, every `#!` text is absent from
// its file, every spec section is a heading of the spec, every «Gap:» names a task with a line under «## Gaps», which
// names exactly the threats and conditions that cite it, «Accepted risks» names exactly the threats each decision's lines accept, a threat in cases
// holds evidence for each case, a case that says no decision accepts its risk holds no evidence, «Open risks» lists
// exactly the cases with none, no citation leaves the repository, and the actors, credentials, sockets and boundaries
// the code and /auto-boundary know each have a row naming its threats. A task ID is checked by its shape only: whether
// the roadmap has it, review checks; so is a risk the text calls open in other words than OPEN_WORDS.
// The decisions are read in tools/docs/threat-model-decisions.mjs. Each check is a pure function of the texts it is
// given; tools/docs/threat-model.test.mjs runs each on the real files and on fixtures made to break it.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACCEPTED, AGENT, acceptedFault } from './threat-model-decisions.mjs';

export { AGENT };

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DOC = 'docs/standards/threat-model.md';
/** Whether a cited path leaves the repository: a `..` segment, or a path that resolves outside it. */
export const escapesRepo = (rel) => rel.split(/[\\/]/).includes('..') || path.isAbsolute(rel) || path.relative(ROOT, path.resolve(ROOT, rel)).split(path.sep)[0] === '..';
/** The repository's files, with `overlay` ({ rel: text }) in front of them; a path outside the repository is never read. */
export function filesOf(overlay = {}) {
  const abs = (rel) => {
    if (escapesRepo(rel)) throw new Error(`${rel} lies outside the repository: the checks read nothing there`);
    return path.join(ROOT, rel);
  };
  return {
    read: (rel) => (rel in overlay ? overlay[rel] : fs.readFileSync(abs(rel), 'utf8')).replace(/\r\n/g, '\n'),
    exists: (rel) => rel in overlay || fs.existsSync(abs(rel)),
    isFile: (rel) => rel in overlay || (fs.existsSync(abs(rel)) && fs.statSync(abs(rel)).isFile()),
    list: (dir) => [...new Set([...fs.readdirSync(abs(dir)), ...Object.keys(overlay).filter((k) => path.posix.dirname(k) === dir).map((k) => path.posix.basename(k))])],
  };
}
export const real = filesOf();

/** The `## ` sections of a markdown text by heading, fenced blocks left out. */
export function sections(text) {
  const out = new Map();
  let name = null, fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const h = /^## (.+)$/.exec(line);
    if (h) { name = h[1].trim(); out.set(name, []); } else if (name) out.get(name).push(line);
  }
  return new Map([...out].map(([k, v]) => [k, v.join('\n')]));
}

/** The `### T-n <title>` threats of «## Threats», each with the lines under it. */
export function threats(doc) {
  const out = [];
  for (const line of (sections(doc).get('Threats') ?? '').split('\n')) {
    const h = /^### (T-\d+)\s+(.+)$/.exec(line);
    if (h) out.push({ id: h[1], title: h[2], lines: [] }); else if (out.length) out.at(-1).lines.push(line);
  }
  return out;
}

const TASK = /^(?:[ABEHNORSUVW]-\d+|#\d+)$/; // docs/standards/roadmap.md §1: the letters a task takes
const CODE_ROOT = /^(?:packages|tools|deploy|docs|\.claude)\//;
// Where a mitigation's code lives: a doc or a skill can be cited, but it stops nothing at run time.
const CODE = /^(?:packages|tools|deploy)\//;
// A citation by line, which rots within days: `path.ext:12`, `path#L12`, `ADR-012:35`.
const LINE_REF = /[\w./-]+\.(?:ts|tsx|mts|cts|mjs|cjs|js|json|ya?ml|sh|md)(?::\d+|#L\d+)|[\w./-]*\w\.\w+(?::\d+|#L\d+)\b|\bADR-\d{3}:\d+/g;
const BARE = /^[^/\s]+\.(?:ts|tsx|mts|cts|mjs|cjs|js|ya?ml|sh|md)$/;
// Outside backticks and link targets: a repository path, or a source file's bare name, that no check would resolve.
const PROSE_PATH = /(?<![\w./-])(?:packages|tools|deploy|docs|\.claude)\/[^\s)»,;]*/g;
const PROSE_FILE = /(?<![\w./-])[\w-]+\.(?:ts|tsx|mts|cts|mjs|cjs|sh|ya?ml)\b/g;
const TEST_LINE = /^\s*- Test: `([^`]+)` — (.+)$/;
const LABEL = /^\s*- (?:Mitigation|Test|Accepted by|Gap|Planned): /;
const NEAR_LABEL = /^\s*- (?:mitigations?|tests?|accepted|gaps?|planned)\b/i;
export const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Every backticked repository path, split at `#` into the path and the anchor it must hold; `#!text` is text it must
 * not hold (`negative`): a claim that something is missing, which the fix would break.
 */
export function codeCitations(text) {
  return [...text.matchAll(/`([^`\s]+)`/g)].map((m) => m[1]).filter((t) => CODE_ROOT.test(t)).map((t) => {
    const i = t.indexOf('#');
    if (i < 0) return { token: t, path: t, anchor: null, negative: false };
    const negative = t[i + 1] === '!';
    return { token: t, path: t.slice(0, i), anchor: t.slice(i + (negative ? 2 : 1)), negative };
  });
}

// Test files are read by TypeScript's parser, as the imports gate reads code: comments and strings hold no test.
const require = createRequire(import.meta.url);
let ts = null; // loaded on first use
const KIND = { '.tsx': 'TSX', '.jsx': 'JSX', '.js': 'JS', '.mjs': 'JS', '.cjs': 'JS' };
const TEST = new Set(['test', 'it', 'test.describe']); // the calls whose title a threat may cite
const SUITE = /^(?:test|it|describe|suite)(?:\.|$)/; // a call that declares a test or a group of them
const OFF = /\.(?:skip|todo|fixme|fail)$/; // what does not run, or runs to fail
const titlesRead = new Map();
/** A callee as a dotted name (`test.describe.skip`); null for anything else. */
const dotted = (e) => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) && dotted(e.expression) ? `${dotted(e.expression)}.${e.name.text}` : null);

/**
 * The titles of a test file's tests that run, as JavaScript reads the string (a template with `${}` left out). Not
 * counted: a test in a comment or a string; `test.skip(`, `test.todo(`, `test.fixme(` or `test.fail(` and every test in
 * such a group (`describe.skip(`, `test.describe.fixme(`); a test or group whose options say `skip` or `todo` with a
 * literal (`{ skip: true }`, `{ todo: 'later' }`), and every test inside it; and a test, group or file that holds
 * `test.skip()` or `test.fixme(true)` as a statement. A skip on a condition (`{ skip: process.platform === 'win32' }`,
 * `test.skip(!process.env.X, …)`) still counts: the document names where its tests do not run.
 */
export function testTitles(source, file = 'cited.test.ts') {
  const key = `${path.extname(file)}\n${source}`;
  if (titlesRead.has(key)) return titlesRead.get(key);
  ts ??= require('typescript');
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, ts.ScriptKind[KIND[path.extname(file)] ?? 'TS']);
  const text = (n) => (n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null);
  const offByOption = (n) => ts.isObjectLiteralExpression(n) && n.properties.some((p) => ts.isPropertyAssignment(p)
    && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && /^(?:skip|todo)$/.test(p.name.text)
    && (p.initializer.kind === ts.SyntaxKind.TrueKeyword || text(p.initializer) !== null));
  const offByStatement = (statements) => statements.some((s) => ts.isExpressionStatement(s) && ts.isCallExpression(s.expression)
    && SUITE.test(dotted(s.expression.expression) ?? '') && OFF.test(dotted(s.expression.expression))
    && (!s.expression.arguments.length || s.expression.arguments[0].kind === ts.SyntaxKind.TrueKeyword));
  const out = new Set();
  const walk = (node, off) => {
    const name = ts.isCallExpression(node) ? dotted(node.expression) : null;
    const [first, ...rest] = name && SUITE.test(name) ? node.arguments : [];
    if (first && (text(first) !== null || ts.isTemplateExpression(first))) { // it declares a test or a group
      const body = rest.at(-1);
      off ||= OFF.test(name) || rest.some(offByOption)
        || Boolean(body && (ts.isArrowFunction(body) || ts.isFunctionExpression(body)) && ts.isBlock(body.body) && offByStatement(body.body.statements));
      if (!off && TEST.has(name) && text(first) !== null) out.add(text(first));
    }
    ts.forEachChild(node, (c) => walk(c, off));
  };
  walk(sf, offByStatement(sf.statements));
  titlesRead.set(key, out);
  return out;
}

/** What is wrong with citing the test titled `title` in the file `rel`, or null. */
function testFault(rel, title, files) {
  if (escapesRepo(rel)) return `cites tests in ${rel}, which climbs out of the repository: a citation stays inside it`;
  if (!files.isFile(rel)) return `cites tests in ${rel}, which does not exist`;
  return testTitles(files.read(rel), rel).has(title) ? null : `${rel} has no test «${title}»`;
}

const codeFault = (c, files) => {
  if (escapesRepo(c.path)) return `cites ${c.token}, which climbs out of the repository: a citation stays inside it`;
  if (!files.exists(c.path)) return `cites ${c.path}, which does not exist`;
  if (c.anchor === null) return null;
  if (!c.anchor) return `cites ${c.token} with an empty anchor`;
  if (!files.isFile(c.path)) return `cites ${c.token}: an anchor needs a file`;
  // Text that any change leaves in place proves nothing: a line number, a bare file mode, a word of one or two letters.
  // A negative anchor is the other way round: the shorter it is, the more fixes break it (`#!0o`: any file mode at all).
  if (!c.negative && (c.anchor.length < 3 || /^\d+$/.test(c.anchor) || /^0o[0-7]+$/.test(c.anchor))) return `cites ${c.token}: «${c.anchor}» is too weak an anchor (a number, a bare mode or under 3 characters): name a symbol or the call`;
  const holds = files.read(c.path).includes(c.anchor);
  if (c.negative) return holds ? `cites ${c.token}: ${c.path} holds «${c.anchor}», which the line says it lacks: re-read the claim` : null;
  return holds ? null : `cites ${c.token}: ${c.path} has no «${c.anchor}»`;
};

/**
 * «## Gaps»: each task it gives (`- **N-10** …`), with the threats its line names after «Threats:» (null if none)
 * and the conditions after «Condition:» or «Conditions:».
 */
export function gapDefinitions(doc) {
  return [...(sections(doc).get('Gaps') ?? '').matchAll(/^- \*\*([A-Z]-\d+)\*\*(.*)$/gm)].map((m) => ({
    task: m[1],
    threats: /\bThreats?: (T-\d+(?:, T-\d+)*)/.exec(m[2])?.[1].split(', ') ?? null,
    conditions: /\bConditions?: (TM-\d+(?:, TM-\d+)*)/.exec(m[2])?.[1].split(', ') ?? [],
  }));
}
/** The tasks «## Gaps» gives. */
export const definedGaps = (doc) => gapDefinitions(doc).map((g) => g.task);

/** A threat's cases: the lines from each «**(a)», «**(b)» … opening on, or the whole threat when it has none. */
export function threatCases(t) {
  const out = [];
  for (const l of t.lines) {
    const c = /^\*\*\(([a-z])\)/.exec(l);
    if (c) out.push({ id: `${t.id} (${c[1]})`, lines: [l] }); else if (out.length) out.at(-1).lines.push(l);
  }
  return out.length ? out : [{ id: t.id, lines: t.lines }];
}

/** Whether these lines hold a mitigation whose code exists, a test that exists, or an accepting decision. */
function evidenced(lines, files) {
  const mitigated = lines.some((l) => /^\s*- Mitigation:/.test(l) && codeCitations(l).some((c) => c.anchor && !c.negative && CODE.test(c.path) && !codeFault(c, files)));
  const tested = lines.some((l) => { const c = TEST_LINE.exec(l); return c && !testFault(c[1], c[2], files); });
  const accepted = lines.some((l) => /^\s*- Accepted by:/.test(l) && !acceptedFault(l, files));
  return mitigated || tested || accepted;
}

/** The cases of these threats that hold no mitigation in code, no test and no accepting decision. */
const bareCases = (ts, files) => ts.flatMap((t) => threatCases(t).filter((c) => !evidenced(c.lines, files)).map((c) => c.id));

/** What is wrong with a threat as AC-2 holds it, case by case (citations aside, which are checked for the whole document). */
export function threatFault(t, files) {
  const bare = bareCases([t], files);
  return bare.length ? `${bare.join(', ')}: no mitigation in code, no test and no accepting decision` : null;
}

// How the document says a risk is open: nothing mitigates it and no decision accepts it. Words like these, not these alone:
// T-5 (b) said «nobody accepted it here» and passed beside evidence for other risks, as only «nobody has accepted» was known.
const NOBODY = String.raw`(?:nobody|no one|nothing|no (?:decision|ADR)(?: of the owner['’]s)?)`;
const OPEN_WORDS = new RegExp([
  String.raw`\b${NOBODY}(?: \w+){0,2} (?:accept(?:s|ed)?|decide[sd]?)\b`, String.raw`\b(?:accepted|decided) (?:nowhere|by ${NOBODY})\b`,
  String.raw`\bthe owner has(?: not| never)(?: yet)? (?:accepted|decided)\b`, String.raw`\bnot (?:yet )?(?:been )?accepted\b|\bunaccepted\b`,
  String.raw`\buntil (?:they|the owner) (?:answers?|decides?)\b|\bput to the owner\b`, String.raw`\brisk (?:is|stays|remains) (?:still )?open\b`,
].join('|'), 'i');
/** Whether these lines say a risk is open, read as one text: the document wraps its lines anywhere. */
const saysOpen = (lines) => OPEN_WORDS.test(lines.join(' ').replace(/\s+/g, ' '));
const CASE = /^\*\*\([a-z]\)/;

/**
 * A risk the text calls open is its own case, holding no evidence: evidence beside it covers another risk, and would
 * pass the case without the owner ever being asked. A threat in cases says it in a case, not above them.
 */
function openFaults(ts, files) {
  const faults = [];
  for (const t of ts) {
    const first = t.lines.findIndex((l) => CASE.test(l));
    if (first > 0 && saysOpen(t.lines.slice(0, first))) faults.push(`${t.id} says above its cases that no decision accepts a risk: say it in the case whose risk it is`);
    for (const c of threatCases(t)) {
      if (saysOpen(c.lines) && evidenced(c.lines, files)) faults.push(`${c.id} says no decision accepts a risk, yet holds evidence that covers another: give that risk its own case`);
    }
  }
  return faults;
}

/** «## Open risks» lists, one `- **T-n (x)** …` bullet each, exactly the cases that hold no evidence. */
function openRiskFaults(doc, ts, files) {
  const faults = [];
  const bare = bareCases(ts, files);
  const listed = [];
  for (const b of (sections(doc).get('Open risks') ?? '').split('\n').filter((l) => /^- /.test(l))) {
    const id = /^- \*\*(T-\d+(?: \([a-z]\))?)\*\*/.exec(b)?.[1];
    if (!id) faults.push(`«## Open risks»: «${b.slice(0, 40)}…» is not «- **T-n (x)** …»`); else listed.push(id);
  }
  for (const id of bare) if (!listed.includes(id)) faults.push(`«## Open risks» does not list ${id}, which holds no evidence: the owner is asked about every such case`);
  for (const id of listed) if (!bare.includes(id)) faults.push(`«## Open risks» lists ${id}, which is no case without evidence`);
  return faults;
}

/** The threats' own shape: one `### T-n <title>` heading per number, and the fixed labels, never a near miss. */
function shapeFaults(doc, ts) {
  const faults = [];
  for (const h of (sections(doc).get('Threats') ?? '').split('\n').filter((l) => /^###(?!#)/.test(l))) {
    if (!/^### T-\d+\s+\S/.test(h)) faults.push(`«${h}» is not «### T-n <title>»: its lines would count for the threat above it`);
  }
  const seen = new Set();
  for (const t of ts) { if (seen.has(t.id)) faults.push(`${t.id} is given twice: a number is never given again`); seen.add(t.id); }
  for (const t of ts) for (const l of t.lines) {
    if (NEAR_LABEL.test(l) && !LABEL.test(l)) faults.push(`${t.id}: «${l.trim().slice(0, 48)}…» is no label the check reads: «- Mitigation: », «- Test: », «- Accepted by: », «- Gap: » or «- Planned: »`);
  }
  return faults;
}

/** Each task under «## Gaps» names exactly the threats whose «Gap:» lines cite it, and names at least one. */
function gapFaults(doc, ts) {
  const faults = [];
  const defs = gapDefinitions(doc);
  const labels = defs.map((g) => g.task);
  for (const g of new Set(labels)) if (labels.indexOf(g) !== labels.lastIndexOf(g)) faults.push(`${g} is given twice under «## Gaps»`);
  const citedBy = new Map();
  for (const t of ts) for (const l of t.lines) {
    const g = /^\s*- Gap: (.+)$/.exec(l);
    if (g) for (const id of g[1].split(/,\s*/)) citedBy.set(id, new Set([...(citedBy.get(id) ?? []), t.id]));
  }
  for (const { task: label, threats: named } of defs) {
    if (!citedBy.has(label)) faults.push(`${label} is cited by no «Gap:» line`);
    if (!named) { faults.push(`${label} names no threat («Threats: T-n, …»)`); continue; }
    const by = citedBy.get(label) ?? new Set();
    for (const id of named) if (!by.has(id)) faults.push(`${label} names ${id}, whose «Gap:» lines do not cite it`);
    for (const id of by) if (!named.includes(id)) faults.push(`${id} cites ${label}, whose line under «## Gaps» does not name it`);
  }
  return faults;
}

/**
 * «## Accepted risks»: each bullet names, in its first «(T-n, …)», exactly the threats whose «Accepted by:» lines cite
 * the decisions it links, and every decision such a line cites has its bullet.
 */
function acceptedRiskFaults(doc, ts) {
  const faults = [];
  const citing = new Map();
  for (const t of ts) for (const l of t.lines) {
    const m = ACCEPTED.exec(l);
    if (m) citing.set(m[4], new Set([...(citing.get(m[4]) ?? []), t.id]));
  }
  const listed = new Set();
  for (const b of (sections(doc).get('Accepted risks') ?? '').split('\n').filter((l) => /^- /.test(l))) {
    const adrs = [...b.matchAll(/\[(ADR-\d{3})\]\(/g)].map((m) => m[1]);
    const named = /\((T-\d+(?:, T-\d+)*)\)/.exec(b)?.[1].split(', ') ?? [];
    const want = new Set(adrs.flatMap((a) => [...(citing.get(a) ?? [])]));
    for (const a of adrs) listed.add(a);
    const which = adrs.join(', ') || `«${b.slice(0, 40)}…»`;
    for (const id of want) if (!named.includes(id)) faults.push(`«## Accepted risks» for ${which} does not name ${id}, whose «Accepted by:» lines cite it`);
    for (const id of named) if (!want.has(id)) faults.push(`«## Accepted risks» for ${which} names ${id}, whose «Accepted by:» lines do not cite it`);
  }
  for (const a of citing.keys()) if (!listed.has(a)) faults.push(`${a} is cited by an «Accepted by:» line, but «## Accepted risks» has no bullet for it`);
  return faults;
}

/** AC-2: every threat passes, and every citation anywhere in the document resolves. */
export function ac2Faults(doc, files) {
  const faults = [];
  const ts = threats(doc);
  const ids = new Set(ts.map((t) => t.id));
  const gaps = definedGaps(doc);
  if (!ts.length) faults.push('no threat under «## Threats»');
  faults.push(...shapeFaults(doc, ts));
  for (const t of ts) { const f = threatFault(t, files); if (f) faults.push(f); }
  for (const c of codeCitations(doc)) { const f = codeFault(c, files); if (f) faults.push(f); }
  // A citation with a space in it is no citation codeCitations reads, and the prose scan below skips backticks.
  for (const m of doc.matchAll(/`([^`\n]*)`/g)) if (CODE_ROOT.test(m[1]) && /\s/.test(m[1])) faults.push(`cites \`${m[1]}\` with a space in it, which no check resolves: \`path#anchor\` holds none`);
  for (const m of doc.matchAll(LINE_REF)) faults.push(`cites ${m[0]} by its line: cite \`path#anchor\` or a test's title`);
  for (const m of doc.matchAll(/`([^`\s]+)`/g)) if (BARE.test(m[1])) faults.push(`names ${m[1]} without its path`);
  const specHeads = files.read('docs/spec.md').split('\n').filter((l) => /^#{1,4} /.test(l)).map((l) => l.replace(/^#+ /, ''));
  for (const m of doc.matchAll(/\bspec((?:,? (?:and )?«[^»]+»)+)/g)) {
    for (const q of m[1].matchAll(/«([^»]+)»/g)) if (!specHeads.some((h) => h.startsWith(q[1]))) faults.push(`cites spec «${q[1]}», which is no heading of docs/spec.md`);
  }
  for (const line of doc.split(/\r?\n/)) {
    if (/^\s*- Test:/.test(line)) {
      const c = TEST_LINE.exec(line);
      const f = c ? testFault(c[1], c[2], files) : `«${line.trim()}» is not «- Test: \`path\` — <the exact title>»`;
      if (f) faults.push(f);
      continue; // a test's title is quoted as its file writes it, so its words are not read as prose
    }
    if (/^\s*- Accepted by:/.test(line)) { const f = acceptedFault(line, files); if (f) faults.push(f); }
    const g = /^\s*- (Gap|Planned): (.+)$/.exec(line);
    if (g) for (const id of g[2].split(/,\s*/)) {
      if (!TASK.test(id)) faults.push(`${g[1]} «${id}» is no task ID`);
      else if (g[1] === 'Gap' && !gaps.includes(id)) faults.push(`Gap «${id}» has no line under «## Gaps»`);
    }
    const prose = line.replace(/`[^`]*`/g, '').replace(/\]\([^)]*\)/g, ']');
    for (const m of prose.matchAll(PROSE_PATH)) faults.push(`names ${m[0]} outside backticks, where nothing resolves it: cite \`path#anchor\``);
    for (const m of prose.matchAll(PROSE_FILE)) faults.push(`names ${m[0]} without its path`);
  }
  for (const m of new Set(doc.match(/\bT-\d+(?!\d)/g) ?? [])) if (!ids.has(m)) faults.push(`names ${m}, which is no threat here`);
  for (const m of new Set(doc.match(/\bGAP-\d+\b/g) ?? [])) faults.push(`names ${m}, a label no task has: file the gap and cite its task`);
  faults.push(...gapFaults(doc, ts));
  faults.push(...acceptedRiskFaults(doc, ts));
  faults.push(...openFaults(ts, files));
  faults.push(...openRiskFaults(doc, ts, files));
  return faults;
}

/** The names a code text gives, read by a pattern; [] when the code no longer reads that way. */
const namesIn = (text, re) => [...(re.exec(text)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);

/** AC-1: the actors, credential kinds and sockets the hub's code knows, and /auto-boundary's boundaries, each have a row. */
export function ac1Faults(doc, code) {
  const faults = [];
  const s = sections(doc);
  const ids = new Set(threats(doc).map((t) => t.id));
  const actors = s.get('Actors') ?? '', bounds = s.get('Trust boundaries') ?? '', assets = s.get('Assets') ?? '';
  const known = {
    'actor (packages/protocol/src/model.ts, Actor)': namesIn(code.model, /export const Actor = z\.enum\(\[([^\]]*)\]\)/),
    'credential (packages/hub/src/api/router.ts, Credential)': namesIn(code.router, /export type Credential = ([^;]*);/),
    'socket (packages/hub/src/api/server.ts, the upgrade)': [...code.server.matchAll(/\bp === '(\/ws[^']*)'/g)].map((m) => m[1]),
    'boundary (.claude/skills/auto-boundary/SKILL.md)': [...(sections(code.skill).get('The boundaries') ?? '').matchAll(/^\|\s*`([\w-]+)`\s*\|/gm)].map((m) => m[1]),
  };
  for (const [what, names] of Object.entries(known)) {
    if (!names.length) { faults.push(`cannot read any ${what}: the code moved, so this test must learn where`); continue; }
    const where = what.startsWith('boundary') ? [...bounds.matchAll(/^\|\s*`([\w-]+)`\s*\|/gm)].map((m) => m[1]) : null;
    for (const n of names) if (where ? !where.includes(n) : !actors.includes(`\`${n}\``)) faults.push(`the ${what.split(' ')[0]} ${n} has no row under «## ${where ? 'Trust boundaries' : 'Actors'}»`);
  }
  for (const row of bounds.split('\n').filter((l) => /^\|\s*`/.test(l))) {
    if (!codeCitations(row).some((c) => c.anchor)) faults.push(`the boundary row «${row.slice(0, 40)}…» cites no code`);
    const cells = row.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length !== 5) { faults.push(`the boundary row «${row.slice(0, 40)}…» has ${cells.length} cells, not 5 (boundary, what crosses it, enforced by, spec, threats)`); continue; }
    if (!/spec «|ADR-\d{3}/.test(cells[3])) faults.push(`the boundary row «${row.slice(0, 40)}…» names no spec section or decision`);
    const named = cells[4].match(/\bT-\d+\b/g) ?? [];
    if (!named.length) faults.push(`the boundary row «${row.slice(0, 40)}…» names no threat, so a change to it re-reads none`);
    for (const id of named) if (!ids.has(id)) faults.push(`the boundary row «${row.slice(0, 40)}…» names ${id}, which is no threat here`);
  }
  for (const kind of [/accounts/i, /secrets/i, /sessions/i, /the owner['’]s decisions/i]) if (!kind.test(assets)) faults.push(`«## Assets» names no ${kind.source.replace(/\[.*\]/, "'")}`);
  return faults;
}

/** AC-3: the four threats the task requires, in its own words, each passing AC-2. */
const REQUIRED = [
  ['T-1', /the hub as a way to run commands on every node/i],
  ['T-2', /a compromised node/i],
  ['T-3', /a repository or page that steers the supervisor through screen text/i],
  ['T-4', /a hostile process on the same computer/i],
];
export function ac3Faults(doc, files) {
  const ts = threats(doc);
  return REQUIRED.flatMap(([id, words]) => {
    const t = ts.find((x) => x.id === id);
    if (!t) return [`${id} is missing`];
    if (!words.test(t.title)) return [`${id} is «${t.title}», not «${words.source}»`];
    const f = threatFault(t, files);
    return f ? [f] : [];
  });
}

/**
 * AC-4: the conditions table: TM-1… unique and in order, each proved, delivered by a task (one with a line under
 * «## Gaps» names that condition there, and each condition such a line names names its task back), needing only conditions that exist.
 */
export function ac4Faults(doc) {
  const faults = [];
  const rows = [...(sections(doc).get('Before an outside login or money') ?? '').matchAll(/^\|\s*(TM-\d+)\s*\|(.*)\|\s*$/gm)].map((m) => ({ id: m[1], cells: m[2].split('|').map((c) => c.trim()) }));
  const ids = rows.map((r) => r.id);
  const defs = gapDefinitions(doc);
  if (!rows.length) faults.push('no condition (| TM-n | … |) under «## Before an outside login or money»');
  rows.forEach((r, k) => {
    if (r.id !== `TM-${k + 1}`) faults.push(`row ${k + 1} is ${r.id}: conditions are TM-1, TM-2, … in order, each once`);
    if (r.cells.length !== 4) { faults.push(`${r.id} has ${r.cells.length + 1} cells, not 5 (ID, condition, proved by, delivered by, needs)`); return; }
    const [condition, proved, delivered, needs] = r.cells;
    if (!condition) faults.push(`${r.id} states no condition`);
    if (!proved || proved === '—') faults.push(`${r.id} says nothing of what proves it`);
    const by = delivered.match(/\b(?:[A-Z]{1,3}-\d+)\b|#\d+/g) ?? [];
    if (!by.some((x) => TASK.test(x))) faults.push(`${r.id} names no task that delivers it`);
    for (const x of by) {
      const gap = defs.find((g) => g.task === x);
      if (!TASK.test(x)) faults.push(`${r.id} is delivered by ${x}, which is no task`);
      else if (gap && !gap.conditions.includes(r.id)) faults.push(`${r.id} is delivered by ${x}, whose line under «## Gaps» names no ${r.id}`);
    }
    if (needs !== '—') for (const x of needs.split(/,\s*/)) if (!ids.includes(x) || x === r.id) faults.push(`${r.id} needs ${x}, which is no other condition`);
  });
  for (const g of defs) for (const id of g.conditions) {
    const r = rows.find((x) => x.id === id);
    if (r?.cells.length === 4 && !(r.cells[2].match(/\b[A-Z]-\d+\b/g) ?? []).includes(g.task)) faults.push(`${g.task} names ${id}, whose «Delivered by» does not name it`);
  }
  for (const m of new Set(doc.match(/\bTM-\d+\b/g) ?? [])) if (!ids.includes(m)) faults.push(`names ${m}, which is no condition in the table`);
  return faults;
}

/** AC-5: ADR-005, -006, -007 and -010 each link to the threat model (G-DOCS-SYNC reads no ADR). */
export function ac5Faults(files) {
  const dir = 'docs/decisions';
  return ['ADR-005', 'ADR-006', 'ADR-007', 'ADR-010'].flatMap((n) => {
    const f = files.list(dir).find((x) => x.startsWith(`${n}-`) && x.endsWith('.md'));
    if (!f) return [`${n} is not in ${dir}`];
    return files.read(`${dir}/${f}`).includes('](../standards/threat-model.md') ? [] : [`${n} does not link to ../standards/threat-model.md`];
  });
}
