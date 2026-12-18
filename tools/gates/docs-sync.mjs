// G-DOCS-SYNC: the docs move with the code (CLAUDE.md, "Keep the docs in step"). Three checks a machine can make:
//   - every FLEET_* and FAKE_CLAUDE_* variable a package reads is documented in docs/spec.md;
//   - every REST route the hub registers is listed in docs/spec.md's REST block, and every route listed there exists;
//   - every repository path a current doc cites (a `backticked` path or a relative link) exists, so a refactor that
//     moves a file cannot leave CLAUDE.md, a README, a standard, a rule or a skill pointing at nothing.
// The RFCs, the spikes and the ADRs are history: they keep the paths they had, and are not checked. A cited path that
// git ignores (a local-only file such as .claude/settings.local.json) is fine where it does not exist.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, exists, read } from './checkout.mjs';
import { isTestFile } from './fca.mjs';

const ENV_SOURCES = /^packages\/(hub|node|keeper|mcp|claude|terminal|protocol|web|fake-claude)\/(src|bin|relay)\/.*\.(ts|tsx|mjs)$/;
const DOCS = /^(CLAUDE\.md|README\.md|docs\/spec\.md|docs\/standards\/[^/]+\.md|docs\/decisions\/README\.md|packages\/[^/]+\/(README|UX)\.md|\.claude\/.+\.md|tools\/[^/]+\/README\.md)$/;
const PATH_ROOTS = /^(packages|tools|docs|scripts|\.claude|\.github)\//;

/** Pure: variables read in `sources` ({rel: text}) that `spec` never names. */
export function undocumentedEnv(sources, spec) {
  const out = [];
  for (const [rel, text] of Object.entries(sources)) {
    for (const m of new Set(text.match(/\b(FLEET|FAKE_CLAUDE)_[A-Z0-9_]+\b/g) ?? [])) {
      if (!new RegExp(`\\b${m}\\b`).test(spec)) out.push(`${rel}: reads ${m}, which docs/spec.md does not document (Configuration)`);
    }
  }
  return [...new Set(out)];
}

/** `route('GET', '/api/x/:id', ...)` calls in the hub's source, as "GET /api/x/:id". */
export function hubRoutes(sources) {
  const out = new Set();
  // Any quote style for both strings ('…', "…" or `…` without a ${} in it).
  const re = /route\(\s*(['"`])(GET|POST|PUT|PATCH|DELETE)\1\s*,\s*(['"`])(\/api\/[^'"`$]+)\3/g;
  for (const text of Object.values(sources)) for (const m of text.matchAll(re)) out.add(`${m[2]} ${m[4]}`);
  return out;
}

/** The routes docs/spec.md's REST block lists, as "GET /api/x/:id" (query strings dropped). */
export function specRoutes(spec) {
  const out = new Set();
  for (const m of spec.matchAll(/^(GET|POST|PUT|PATCH|DELETE)\s+(\/api\/[^\s?]+)/gm)) out.add(`${m[1]} ${m[2]}`);
  return out;
}

/** Pure: route differences, given what the code registers and what the spec lists. `plumbing` are routes served outside the table. */
export function routeErrors(code, spec, plumbing = ['POST /api/login', 'POST /api/logout']) {
  const errors = [];
  for (const r of code) if (!spec.has(r)) errors.push(`packages/hub: serves ${r}, which docs/spec.md's REST block does not list`);
  for (const r of spec) if (!code.has(r) && !plumbing.includes(r)) errors.push(`docs/spec.md: lists ${r}, which the hub does not serve`);
  return errors;
}

/** Pure: repository paths a doc cites, each with its line. */
export function citedPaths(rel, text) {
  const out = [];
  const lines = text.split('\n');
  let fenced = false;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) { fenced = !fenced; return; }
    if (fenced) return;
    for (const m of line.matchAll(/`([^`\s]+)`/g)) {
      const p = m[1].replace(/[#:].*$/, '').replace(/[),.;]+$/, '');
      if (PATH_ROOTS.test(p) && !/[*<>{}$]/.test(p)) out.push({ line: i + 1, path: p });
    }
    for (const m of line.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^[a-z]+:|^#|^mailto:/.test(target)) continue;
      const p = path.posix.normalize(path.posix.join(path.posix.dirname(rel), target.replace(/#.*$/, '')));
      if (!/[*<>{}$]/.test(p)) out.push({ line: i + 1, path: p });
    }
  });
  return out;
}

function gitIgnored(rel) {
  try { execFileSync('git', ['check-ignore', '-q', '--no-index', rel], { cwd: ROOT, stdio: 'ignore' }); return true; } catch { return false; }
}

export function gDocsSync(files) {
  const errors = [];
  const spec = read('docs/spec.md');
  const envSources = {};
  const hubSources = {};
  for (const rel of files) {
    if (ENV_SOURCES.test(rel) && !isTestFile(rel)) envSources[rel] = read(rel);
    if (/^packages\/hub\/src\/.*\.ts$/.test(rel) && !isTestFile(rel)) hubSources[rel] = read(rel);
  }
  errors.push(...undocumentedEnv(envSources, spec));
  errors.push(...routeErrors(hubRoutes(hubSources), specRoutes(spec)));
  for (const rel of files.filter((f) => DOCS.test(f))) {
    for (const c of citedPaths(rel, read(rel))) if (!exists(c.path) && !gitIgnored(c.path)) errors.push(`${rel}:${c.line}: cites ${c.path}, which does not exist`);
  }
  return errors;
}

export function docsSyncSelftest(t) {
  t(undocumentedEnv({ 'a.ts': 'env.FLEET_X ?? env.FLEET_Y' }, 'FLEET_X is the x').length === 1, 'G-DOCS-SYNC catches an undocumented variable');
  t(undocumentedEnv({ 'a.ts': 'env.FLEET_HUB' }, 'FLEET_HUB_PORT only').length === 1, 'G-DOCS-SYNC matches whole variable names');
  const code = hubRoutes({ 'a.ts': "route('GET', '/api/a/:id', h);\nroute( 'POST', '/api/b', h, true);" });
  t(code.has('GET /api/a/:id') && code.has('POST /api/b'), 'G-DOCS-SYNC reads the hub\'s route table');
  t(hubRoutes({ 'b.ts': 'r.route("DELETE", "/api/c/:id", h);\nr.route(`GET`, `/api/d`, h);' }).size === 2, 'G-DOCS-SYNC reads routes in any quote style');
  const spec = specRoutes('```\nGET    /api/a/:id?limit=  -> x\nPOST   /api/b {x}\nPOST   /api/login\n```');
  t(routeErrors(code, spec).length === 0, 'G-DOCS-SYNC accepts a spec that lists every route');
  t(routeErrors(new Set([...code, 'DELETE /api/c']), spec).length === 1 && routeErrors(code, new Set([...spec, 'GET /api/gone'])).length === 1, 'G-DOCS-SYNC catches a route missing from either side');
  const cited = citedPaths('docs/standards/x.md', 'See `packages/a/src/b.ts:12` and [c](../decisions/ADR-001.md#why), not `packages/*/src` or `npm test`.\n```\npackages/in/fence.ts\n```');
  t(cited.length === 2 && cited[0].path === 'packages/a/src/b.ts' && cited[1].path === 'docs/decisions/ADR-001.md', 'G-DOCS-SYNC reads cited paths and relative links, not globs, commands or fenced blocks');
}
