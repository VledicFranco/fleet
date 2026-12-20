// G-FCA: the fractal component architecture holds (docs/standards/architecture.md, ADR-001). A component is reached
// only through its interface, depends only downwards, and states what it is. The same rules hold at every scale:
// a package among packages, and a folder of a package's src/ among its siblings.
//
// Rules, each finding tagged with the part of the component it protects:
//   [map]        every package is in tools/gates/fca-map.mjs with a level, and every entry is a package
//   [interface]  another package is imported by its name and an `exports` subpath only, never by path
//   [boundary]   a relative import never leaves its package
//   [direction]  a package imports only packages on a lower level, and declares each one it imports
//   [deps]       every bare import is declared in the package's package.json (or the root's devDependencies);
//                Node built-ins carry `node:`
//   [doors]      a folder under src/ is reached from outside it only through its index.ts, at every depth
//   [cycles]     no two files import each other in a loop, and no two sibling folders do (type-only imports count)
//   [tests]      source never imports a test or test support (fixtures/, tests/, *.testkit.*) nor names one by new URL;
//                a testkit imports no test
//   [unreadable] a dynamic import or import.meta.resolve takes one string literal, so the graph can be read
//   [resolve]    a relative import names a file that exists
//   [header]     every hand-written source file opens with a comment that says what it is (a testkit too)
import path from 'node:path';
import { builtinModules } from 'node:module';
import { readImports, headerComment } from './imports.mjs';
import { levelsOf } from './fca-map.mjs';

const P = path.posix;
export const SOURCE = /\.(ts|tsx|mts|cts|mjs|cjs|js|jsx)$/;
/** Build output, dependencies and reports: never source. */
export const UNSCANNED = /(^|\/)(node_modules|dist|test-results|playwright-report)\//;
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/;
/** Test support in src/: shared by the tests beside it, held to the source's rules otherwise (a header, no test imported). */
const TESTKIT = /\.testkit\.[cm]?[jt]sx?$/;
/** Tests and what only tests use: a package's top-level tests/ and fixtures/, and a *.testkit.ts beside the tests in src/. */
export const isTestFile = (rel) => TEST.test(rel) || TESTKIT.test(rel) || /^packages\/[^/]+\/(tests|fixtures)\//.test(rel);
const BUILTINS = new Set(builtinModules.filter((m) => !m.startsWith('_')));
const DEP_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

/** `@scope/name/sub` -> `@scope/name`; `name/sub` -> `name`. */
export function packageName(spec) {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/** The subpaths a package.json's `exports` field offers, as `.`, `./main`, ... */
export function exportKeys(pkg) {
  const e = pkg?.exports;
  if (!e) return [];
  if (typeof e === 'string') return ['.'];
  const keys = Object.keys(e);
  return keys.every((k) => k.startsWith('.')) ? keys : ['.'];
}

const declared = (pkg, name) => DEP_FIELDS.some((f) => pkg?.[f] && Object.hasOwn(pkg[f], name));

/**
 * Pure: the findings for a virtual repository, so the self-tests can build one in memory.
 * repo = { packages: { <dir>: packageJson|null }, rootPkg, files: { <rel>: text } } with files under packages/<dir>/.
 * @returns {Array<{ file: string, line: number, rule: string, message: string }>}
 */
export function fcaFindings(repo, map = levelsOf(Object.keys(repo.packages))) {
  const out = [];
  const add = (file, line, rule, message) => out.push({ file, line, rule, message });
  const dirs = Object.keys(repo.packages);
  for (const d of dirs) if (!map[d]) add(`packages/${d}`, 0, 'map', `@fleet/${d} has no level: add it to tools/gates/fca-map.mjs and to the table in docs/standards/architecture.md`);
  for (const d of Object.keys(map)) if (!repo.packages[d]) add(`packages/${d}`, 0, 'map', `tools/gates/fca-map.mjs lists ${d}, which is not a package: delete the entry`);

  const fileSet = new Set(Object.keys(repo.files));
  const resolveRel = (rel) => {
    if (fileSet.has(rel)) return rel;
    for (const ext of ['.ts', '.tsx', '.mjs', '.js']) if (fileSet.has(rel + ext)) return rel + ext;
    for (const ext of ['.ts', '.tsx']) if (fileSet.has(`${rel}/index${ext}`)) return `${rel}/index${ext}`;
    return null;
  };
  /** edges[pkgDir] = Array<[from, to]>, for the cycle checks */
  const edges = {};
  const usedFleet = {};

  for (const [file, text] of Object.entries(repo.files)) {
    const m = /^packages\/([^/]+)\/(.*)$/.exec(file);
    if (!m) continue;
    const [, dir, inPkg] = m;
    const pkg = repo.packages[dir];
    const level = map[dir]?.level;
    const testFile = isTestFile(file);
    const kit = TESTKIT.test(file);
    if ((!testFile || kit) && !headerComment(text)) add(file, 1, 'header', 'opens without a comment that says what this file is (the Documentation part: one or two lines before the first import)');
    let parsed;
    try { parsed = readImports(file, text); } catch (e) { add(file, 0, 'unreadable', `could not be parsed: ${e.message}`); continue; }
    for (const u of parsed.unreadable) add(file, u.line, 'unreadable', `${u.what} with a computed argument: write the specifier as one string literal so the architecture check can read it`);
    for (const { spec, line, kind } of parsed.imports) {
      if (spec.startsWith('node:')) continue;
      if (kind === 'url') {
        // A file this module names to run or read (a bin, a relay script, the built UI): it stays inside the package,
        // except in the suite, which drives every process by path.
        const target = P.normalize(P.join(P.dirname(file), spec));
        if (map[dir]?.kind !== 'suite' && target !== `packages/${dir}` && !target.startsWith(`packages/${dir}/`)) add(file, line, 'boundary', `names a file outside its package (new URL('${spec}', import.meta.url)): import the other package through its exports, which can export the path`);
        if (!testFile && (isTestFile(target) || isTestFile(`${target}/`))) add(file, line, 'tests', `source names test code to run or read (${target}): move what it needs out of the test, or into the source`);
        continue;
      }
      if (spec.startsWith('.') || spec.startsWith('/')) {
        if (spec.startsWith('/')) { add(file, line, 'boundary', `imports an absolute path (${spec}): import a package by its name, or a file of this package by a relative path`); continue; }
        const target = P.normalize(P.join(P.dirname(file), spec));
        const tm = /^packages\/([^/]+)\//.exec(target);
        if (!tm || tm[1] !== dir) {
          const other = tm?.[1];
          add(file, line, 'boundary', other ? `reaches into @fleet/${other} by path (${spec}): import '@fleet/${other}' (or a subpath its package.json exports) instead` : `reaches outside its package by path (${spec})`);
          continue;
        }
        if (!SOURCE.test(target) && /\.[a-z]+$/.test(target) && !/\.[cm]?[jt]sx?$/.test(target)) continue; // an asset (css, json)
        const resolved = resolveRel(target);
        if (!resolved) { add(file, line, 'resolve', `imports ${spec}, which does not exist`); continue; }
        if (!testFile && isTestFile(resolved)) add(file, line, 'tests', `source imports test code (${resolved}): move what it needs out of the test, or into the source`);
        else if (kit && TEST.test(resolved)) add(file, line, 'tests', `test support imports a test (${resolved}), which would run its tests wherever the support is used: move what both need into the testkit`);
        const door = doorViolation(file, resolved);
        if (door) add(file, line, 'doors', door);
        (edges[dir] ??= []).push([file, resolved]);
        continue;
      }
      const name = packageName(spec);
      if (BUILTINS.has(name) || BUILTINS.has(spec)) { add(file, line, 'deps', `imports the Node built-in '${spec}' without the node: prefix: write 'node:${spec}'`); continue; }
      if (name.startsWith('@fleet/')) {
        const other = name.slice('@fleet/'.length);
        if (other === dir) { add(file, line, 'interface', `imports its own package by name (${spec}): use a relative path inside a package`); continue; }
        const otherPkg = repo.packages[other];
        if (otherPkg === undefined) { add(file, line, 'interface', `imports ${name}, which is not a package of this repository`); continue; }
        const sub = '.' + spec.slice(name.length);
        const keys = exportKeys(otherPkg);
        if (!keys.includes(sub)) add(file, line, 'interface', `imports ${spec}, which ${name} does not export: its interface is ${keys.length ? keys.map((k) => (k === '.' ? `'${name}'` : `'${name}/${k.slice(2)}'`)).join(', ') : 'empty'}${/\/(src|dist)\//.test(spec + '/') ? ' (never reach into src/ or dist/)' : ''}`);
        const ol = map[other]?.level;
        if (level !== undefined && ol !== undefined && ol >= level) add(file, line, 'direction', `@fleet/${dir} (level ${level}) imports @fleet/${other} (level ${ol}): a package imports only lower levels; move the shared piece down (docs/standards/architecture.md)`);
        if (!declared(pkg, name)) add(file, line, 'direction', `imports ${name}, which packages/${dir}/package.json does not declare in dependencies`);
        (usedFleet[dir] ??= new Set()).add(name);
        continue;
      }
      if (!declared(pkg, name) && !declared({ devDependencies: repo.rootPkg?.devDependencies }, name)) add(file, line, 'deps', `imports ${name}, which packages/${dir}/package.json does not declare (code nobody declared is a dependency nobody reviews)`);
    }
  }
  for (const d of dirs) {
    const pkg = repo.packages[d];
    for (const f of DEP_FIELDS) {
      for (const name of Object.keys(pkg?.[f] ?? {})) {
        if (!name.startsWith('@fleet/')) continue;
        const other = name.slice('@fleet/'.length);
        if (!repo.packages[other]) add(`packages/${d}/package.json`, 0, 'direction', `declares ${name}, which is not a package of this repository`);
        else if (map[d] && map[other] && map[other].level >= map[d].level) add(`packages/${d}/package.json`, 0, 'direction', `declares ${name} (level ${map[other].level}) on level ${map[d].level}: a package depends only on lower levels`);
        else if (!usedFleet[d]?.has(name)) add(`packages/${d}/package.json`, 0, 'direction', `declares ${name} but no file imports it: drop the declaration`);
      }
    }
  }
  for (const [d, list] of Object.entries(edges)) out.push(...cycleFindings(d, list));
  return out;
}

/** The src/-relative folder chain of a file of a package ([] for a file outside src/ or directly in it). */
function srcDirs(file) {
  const m = /^packages\/[^/]+\/src\/(.*)$/.exec(file);
  if (!m) return [];
  return m[1].split('/').slice(0, -1);
}

/**
 * [doors]: when `to` lies inside a folder that does not contain `from`, it must be that folder's index file.
 * Files outside src/ (bin, tests, config) stand at the package's root, so they may import any file directly in src/
 * and any top folder's door.
 */
export function doorViolation(from, to) {
  if (!/^packages\/[^/]+\/src\//.test(to)) return null;
  const a = srcDirs(from);
  const b = srcDirs(to);
  let k = 0;
  while (k < a.length && k < b.length && a[k] === b[k]) k++;
  if (b.length === k) return null; // `to` is directly in a folder that holds `from`
  const folder = b.slice(0, k + 1).join('/');
  const base = P.basename(to);
  if (b.length === k + 1 && /^index\.(ts|tsx|mjs|js)$/.test(base)) return null;
  return `reaches inside ${folder}/ (${to.replace(/^packages\/[^/]+\//, '')}): import ${folder}/index.ts, its door, and export what you need from there`;
}

/** Tarjan's strongly connected components over `edges`; components of more than one node, or a node on itself. */
export function stronglyConnected(edges) {
  const graph = new Map();
  for (const [a, b] of edges) { if (!graph.has(a)) graph.set(a, new Set()); graph.get(a).add(b); if (!graph.has(b)) graph.set(b, new Set()); }
  let index = 0;
  const idx = new Map(), low = new Map(), on = new Set(), stack = [], out = [];
  const strong = (v) => {
    idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
    for (const w of graph.get(v)) {
      if (!idx.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const comp = [];
      let w;
      do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v);
      if (comp.length > 1 || graph.get(v).has(v)) out.push(comp.sort());
    }
  };
  for (const v of graph.keys()) if (!idx.has(v)) strong(v);
  return out;
}

/** [cycles] for one package: between files, and between sibling folders (and loose files) at every depth. */
export function cycleFindings(dir, list) {
  const out = [];
  for (const comp of stronglyConnected(list)) {
    out.push({ file: comp[0], line: 0, rule: 'cycles', message: `files import each other in a loop: ${comp.join(' → ')}. Move what they share into a file both import` });
  }
  // Sibling units: for an edge a -> b, the children of their deepest common folder that hold each.
  const unitEdges = [];
  for (const [a, b] of list) {
    const pa = a.split('/'), pb = b.split('/');
    let k = 0;
    while (k < pa.length - 1 && k < pb.length - 1 && pa[k] === pb[k]) k++;
    // A file directly in the common folder is a unit of its own; a deeper one stands for the folder that holds it.
    const unit = (parts) => (k >= parts.length - 1 ? parts.join('/') : parts.slice(0, k + 1).join('/') + '/');
    const ua = unit(pa), ub = unit(pb);
    if (ua.endsWith('/') || ub.endsWith('/')) unitEdges.push([ua, ub]); // two loose files: a file edge, checked above
  }
  for (const comp of stronglyConnected(unitEdges)) {
    out.push({ file: comp[0], line: 0, rule: 'cycles', message: `folders depend on each other in a loop: ${comp.join(' ↔ ')}. One of them is below the other: move the piece that points up into the lower one, or into a folder both import` });
  }
  return out;
}

/** Self-tests: `t(condition, what it proves)`, as run-gates.mjs --selftest runs them. */
export function fcaSelftest(t) {
  const H = '// A file.\n';
  const pkg = (name, extra = {}) => ({ name: `@fleet/${name}`, private: true, type: 'module', exports: { '.': './src/index.ts' }, ...extra });
  const map = { base: { level: 0 }, mid: { level: 1 }, top: { level: 2 }, peer: { level: 2 } };
  const repo = (files, over = {}) => ({
    packages: { base: pkg('base'), mid: pkg('mid', { dependencies: { '@fleet/base': '*' } }), top: pkg('top', { dependencies: { '@fleet/mid': '*', '@fleet/base': '*', zod: '*' } }), peer: pkg('peer'), ...over },
    rootPkg: { devDependencies: { tsx: '*' } },
    files: { 'packages/base/src/index.ts': H, 'packages/mid/src/index.ts': `${H}import '@fleet/base';\n`, 'packages/top/src/index.ts': `${H}import '@fleet/mid';\nimport '@fleet/base';\n`, ...files },
  });
  const rules = (r) => fcaFindings(r, map).map((f) => f.rule);
  t(fcaFindings(repo({}), map).length === 0, 'G-FCA accepts a clean repository');
  t(rules(repo({ 'packages/mid/src/x.ts': `${H}import { a } from '../../base/src/a.ts';\n` })).includes('boundary'), 'G-FCA [boundary] refuses a relative path into another package');
  t(rules(repo({ 'packages/top/src/x.ts': `${H}import { a } from '@fleet/base/src/a.ts';\n` })).includes('interface'), 'G-FCA [interface] refuses a deep import past the exports map');
  t(rules(repo({ 'packages/base/src/x.ts': `${H}import '@fleet/mid';\n` }, { base: pkg('base', { dependencies: { '@fleet/mid': '*' } }) })).filter((r) => r === 'direction').length >= 2, 'G-FCA [direction] refuses an upward import and its declaration');
  t(rules(repo({ 'packages/top/src/x.ts': `${H}import '@fleet/peer';\n` }, { top: pkg('top', { dependencies: { '@fleet/mid': '*', '@fleet/base': '*', '@fleet/peer': '*' } }) })).includes('direction'), 'G-FCA [direction] refuses an import between packages on the same level (node and hub)');
  t(rules(repo({ 'packages/mid/src/x.ts': `${H}import '@fleet/base';\nimport 'react';\n` })).includes('deps'), 'G-FCA [deps] refuses an undeclared dependency');
  t(!rules(repo({ 'packages/mid/bin/x.mjs': `${H}import 'tsx/esm/api';\n` })).includes('deps'), 'G-FCA [deps] accepts a root devDependency (tooling)');
  t(rules(repo({ 'packages/mid/src/x.ts': `${H}import fs from 'fs';\n` })).includes('deps'), 'G-FCA [deps] asks for the node: prefix on a built-in');
  t(rules(repo({ 'packages/top/src/a/x.ts': H, 'packages/top/src/a/index.ts': `${H}export * from './x.ts';\n`, 'packages/top/src/y.ts': `${H}import { x } from './a/x.ts';\n` })).includes('doors'), 'G-FCA [doors] refuses reaching past a folder\'s index.ts');
  t(!rules(repo({ 'packages/top/src/a/x.ts': H, 'packages/top/src/a/index.ts': `${H}export * from './x.ts';\n`, 'packages/top/src/y.ts': `${H}import { x } from './a/index.ts';\n` })).includes('doors'), 'G-FCA [doors] accepts the door');
  t(rules(repo({ 'packages/top/src/a/b/x.ts': H, 'packages/top/src/a/b/index.ts': `${H}export * from './x.ts';\n`, 'packages/top/src/a/y.ts': `${H}import { x } from './b/x.ts';\n` })).includes('doors'), 'G-FCA [doors] holds at every depth');
  t(!rules(repo({ 'packages/top/src/a/x.ts': H, 'packages/top/bin/run.mjs': `${H}import '../src/main.ts';\n`, 'packages/top/src/main.ts': H })).includes('doors'), 'G-FCA [doors] lets a bin reach a file directly in src/');
  t(rules(repo({ 'packages/top/src/a.ts': `${H}import './b.ts';\n`, 'packages/top/src/b.ts': `${H}import type { A } from './a.ts';\n` })).includes('cycles'), 'G-FCA [cycles] refuses two files importing each other, a type-only import included');
  t(rules(repo({ 'packages/top/src/a/index.ts': `${H}export * from './x.ts';\n`, 'packages/top/src/a/x.ts': `${H}import '../b/index.ts';\n`, 'packages/top/src/b/index.ts': `${H}export * from './y.ts';\n`, 'packages/top/src/b/y.ts': `${H}import '../a/index.ts';\n` })).includes('cycles'), 'G-FCA [cycles] refuses two sibling folders that import each other without a file loop');
  t(rules(repo({ 'packages/top/src/x.ts': `${H}import './x.test.ts';\n`, 'packages/top/src/x.test.ts': "import './x.ts';\n" })).includes('tests'), 'G-FCA [tests] refuses source that imports a test');
  t(rules(repo({ 'packages/top/src/x.ts': `${H}import { w } from './world.testkit.ts';\n`, 'packages/top/src/world.testkit.ts': `${H}export const w = 1;\n` })).includes('tests'), 'G-FCA [tests] refuses source that imports a testkit (test support in src/)');
  t(rules(repo({ 'packages/top/src/index.ts': `${H}export * from './world.testkit.ts';\n`, 'packages/top/src/world.testkit.ts': `${H}export const w = 1;\n` })).includes('tests'), 'G-FCA [tests] refuses a door that re-exports a testkit');
  t(!rules(repo({ 'packages/top/src/x.test.ts': "import { w } from './world.testkit.ts';\n", 'packages/top/src/world.testkit.ts': `${H}export const w = 1;\n` })).includes('tests'), 'G-FCA [tests] lets a test import a testkit');
  t(rules(repo({ 'packages/top/src/x.ts': `${H}const u = new URL('./run.testkit.mjs', import.meta.url);\n`, 'packages/top/src/run.testkit.mjs': `${H}export {};\n` })).includes('tests'), 'G-FCA [tests] refuses source that names a testkit to run (new URL)');
  t(rules(repo({ 'packages/top/src/x.ts': `${H}const u = new URL('../fixtures', import.meta.url);\n` })).includes('tests'), 'G-FCA [tests] refuses source that names a fixtures folder (new URL, no slash)');
  t(rules(repo({ 'packages/top/src/world.testkit.ts': `${H}import './x.test.ts';\n`, 'packages/top/src/x.test.ts': "import { test } from 'node:test';\n" })).includes('tests'), 'G-FCA [tests] refuses a testkit that imports a test');
  t(rules(repo({ 'packages/top/src/world.testkit.ts': 'export const w = 1;\n' })).includes('header'), 'G-FCA [header] asks a testkit for one, as any source');
  t(rules(repo({ 'packages/top/src/x.ts': `${H}const m = await import(name);\n` })).includes('unreadable'), 'G-FCA [unreadable] refuses a computed dynamic import');
  t(rules(repo({ 'packages/top/src/x.ts': "import '@fleet/mid';\n" })).includes('header'), 'G-FCA [header] refuses a source file without a header comment');
  t(!rules(repo({ 'packages/top/src/x.test.ts': "import { test } from 'node:test';\n" })).includes('header'), 'G-FCA [header] does not ask tests for one');
  t(rules(repo({ 'packages/top/src/x.ts': `${H}import './gone.ts';\n` })).includes('resolve'), 'G-FCA [resolve] refuses an import of a missing file');
  t(rules(repo({}, { stray: pkg('stray') })).includes('map'), 'G-FCA [map] refuses a package with no level');
  t(rules(repo({}, { mid: pkg('mid', { dependencies: { '@fleet/base': '*' } }), top: pkg('top', { dependencies: { '@fleet/base': '*', zod: '*' } }) })).length === 1, 'G-FCA [direction] refuses an import of a package not declared');
  t(rules(repo({ 'packages/top/src/index.ts': `${H}import '@fleet/mid';\n` })).includes('direction'), 'G-FCA [direction] refuses a declared @fleet dependency nothing imports');
  t(rules(repo({ 'packages/top/src/util.ts': `${H}import './s/index.ts';\n`, 'packages/top/src/s/index.ts': `${H}export const a = 1;\n`, 'packages/top/src/s/y.ts': `${H}import '../util.ts';\n` })).includes('cycles'), 'G-FCA [cycles] refuses a loose file and a folder that import each other');
  t(doorViolation('packages/x/tests/a.spec.ts', 'packages/x/src/harness.ts') === null, 'G-FCA [doors] lets a suite import its own loose src files');
  t(rules(repo({ 'packages/top/src/x.ts': `${H}const f = new URL('../../mid/src/secret.ts', import.meta.url);\n` })).includes('boundary'), 'G-FCA [boundary] refuses a new URL path into another package');
  t(!rules(repo({ 'packages/top/src/x.ts': `${H}const d = new URL('../dist', import.meta.url);\nconst root = new URL('..', import.meta.url);\n` })).length, 'G-FCA accepts a new URL path inside its own package (a built folder, the package root)');
  t(rules(repo({ 'packages/top/src/x.ts': `${H}import { createRequire } from 'node:module';\nconst r = createRequire(import.meta.url);\nr('react');\n` })).includes('deps'), 'G-FCA [deps] sees through a renamed createRequire');
}

/** The gate over this checkout: every package's package.json and every source file under packages/. */
export async function gFca(files) {
  const { EXC, read, unreasonedExceptions, staleException } = await import('./checkout.mjs');
  const packages = {};
  for (const rel of files) {
    const m = /^packages\/([^/]+)\/package\.json$/.exec(rel);
    if (m) { try { packages[m[1]] = JSON.parse(read(rel)); } catch { packages[m[1]] = null; } }
  }
  const repo = { packages, rootPkg: JSON.parse(read('package.json')), files: {} };
  for (const rel of files) if (/^packages\//.test(rel) && SOURCE.test(rel) && !UNSCANNED.test(rel) && !rel.endsWith('.d.ts')) repo.files[rel] = read(rel);
  const excused = EXC['G-FCA'] ?? {};
  const findings = fcaFindings(repo);
  const keys = new Set(findings.map((f) => `${f.file} [${f.rule}]`));
  const errors = [...unreasonedExceptions('G-FCA')];
  for (const f of findings) if (!excused[`${f.file} [${f.rule}]`]) errors.push(`${f.file}${f.line ? `:${f.line}` : ''} [${f.rule}] ${f.message}`);
  for (const key of Object.keys(excused)) errors.push(...staleException('G-FCA', key, keys.has(key)));
  return errors;
}
