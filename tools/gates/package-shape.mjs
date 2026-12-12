// G-PACKAGE-SHAPE: every workspace package is a component a reader and a machine can see whole (FCA, ADR-001):
// a name, an interface (its `exports` map, whose targets exist), tests and a `test` script to run them, and a README
// that states the eight parts. A suite (e2e) has no interface: it is tests only.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './checkout.mjs';
import { EIGHT_PARTS, PACKAGES } from './fca-map.mjs';
import { exportKeys } from './fca.mjs';

/**
 * Pure. `has(rel)` says whether a path inside the package exists; `tests` is how many test files it holds; `readme`
 * its README text or null.
 */
export function packageShapeErrors(dir, pkg, { has, tests, readme }, kind = PACKAGES[dir]?.kind) {
  const rel = `packages/${dir}`;
  if (!pkg) return [`${rel}: package.json is missing or not valid JSON`];
  const errors = [];
  if (pkg.name !== `@fleet/${dir}`) errors.push(`${rel}: package.json "name" is ${JSON.stringify(pkg.name)}; a package is named @fleet/<its folder>`);
  if (pkg.private !== true) errors.push(`${rel}: package.json must say "private": true (nothing is published, D-4)`);
  if (pkg.type !== 'module') errors.push(`${rel}: package.json must say "type": "module"`);
  if (kind !== 'suite') {
    const e = pkg.exports;
    const main = typeof e === 'string' ? e : e?.['.'];
    if (main !== './src/index.ts') errors.push(`${rel}: its interface ("exports" ".") must be ./src/index.ts, the package's door`);
    if (e && typeof e === 'object') {
      for (const [k, v] of Object.entries(e)) if (typeof v === 'string' && !has(v.replace(/^\.\//, ''))) errors.push(`${rel}: exports "${k}" points at ${v}, which does not exist`);
    }
  }
  if (!pkg.scripts?.test) errors.push(`${rel}: package.json has no "test" script (Verification: how to run this component's tests)`);
  if (tests === 0) errors.push(`${rel}: has no tests (${kind === 'suite' ? 'tests/*.spec.ts' : 'src/**/*.test.ts'}); every component carries its own verification`);
  if (readme === null) errors.push(`${rel}: README.md is missing (the component's documentation: its eight parts)`);
  else {
    const headings = [...readme.matchAll(/^##\s+(.+?)\s*$/gm)].map((m) => m[1].toLowerCase());
    const missing = EIGHT_PARTS.filter((p) => !headings.some((h) => h.startsWith(p.toLowerCase())));
    if (missing.length) errors.push(`${rel}: README.md does not state ${missing.map((m) => `"## ${m}"`).join(', ')} (docs/standards/architecture.md, "The eight parts")`);
    for (const k of exportKeys(pkg)) {
      if (k === '.') continue;
      const sub = `${pkg.name}/${k.slice(2)}`;
      if (!readme.includes(sub)) errors.push(`${rel}: README.md does not name the subpath export ${sub} (every door is documented)`);
    }
  }
  return errors;
}

function countTests(abs, re) {
  if (!fs.existsSync(abs)) return 0;
  let n = 0;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    if (e.isDirectory()) n += countTests(path.join(abs, e.name), re);
    else if (re.test(e.name)) n++;
  }
  return n;
}

/** The packages are the folders of packages/ that git tracks files in (a leftover untracked folder is not one). */
export function gPackageShape(files) {
  const errors = [];
  const dirs = [...new Set(files.map((f) => /^packages\/([^/]+)\//.exec(f)?.[1]).filter(Boolean))].sort();
  for (const dir of dirs) {
    const abs = path.join(ROOT, 'packages', dir);
    let pkg = null;
    try { pkg = JSON.parse(fs.readFileSync(path.join(abs, 'package.json'), 'utf8')); } catch { /* reported */ }
    const kind = PACKAGES[dir]?.kind;
    const tests = kind === 'suite' ? countTests(path.join(abs, 'tests'), /\.spec\.ts$/) : countTests(path.join(abs, 'src'), /\.test\.tsx?$/);
    const readmePath = path.join(abs, 'README.md');
    const readme = fs.existsSync(readmePath) ? fs.readFileSync(readmePath, 'utf8') : null;
    errors.push(...packageShapeErrors(dir, pkg, { has: (f) => fs.existsSync(path.join(abs, f)), tests, readme }, kind));
  }
  return errors;
}

export function packageShapeSelftest(t) {
  const readme = `# x\n${['Interface', 'Boundary', 'Ports', 'Domain', 'Inside', 'Verification', 'Observability', 'Documentation'].map((p) => `## ${p}\ntext\n`).join('')}`;
  const ok = { name: '@fleet/x', private: true, type: 'module', exports: { '.': './src/index.ts' }, scripts: { test: 't' } };
  const env = { has: () => true, tests: 1, readme };
  t(packageShapeErrors('x', ok, env, 'library').length === 0, 'G-PACKAGE-SHAPE accepts a complete package');
  t(packageShapeErrors('x', { ...ok, name: 'x' }, env, 'library').length === 1, 'G-PACKAGE-SHAPE wants the name @fleet/<folder>');
  t(packageShapeErrors('x', { ...ok, exports: { '.': './src/main.ts' } }, env, 'library').length === 1, 'G-PACKAGE-SHAPE wants src/index.ts as the door');
  t(packageShapeErrors('x', ok, { ...env, readme: '# x\n## Interface\n' }, 'library').length === 1, 'G-PACKAGE-SHAPE wants the eight parts in the README');
  t(packageShapeErrors('x', ok, { ...env, tests: 0 }, 'library').length === 1, 'G-PACKAGE-SHAPE wants tests');
  t(packageShapeErrors('x', { ...ok, exports: { '.': './src/index.ts', './main': './src/main.ts' } }, env, 'library').some((e) => /@fleet\/x\/main/.test(e)), 'G-PACKAGE-SHAPE wants every subpath door named in the README');
  t(packageShapeErrors('x', { ...ok, exports: undefined }, env, 'suite').length === 0, 'G-PACKAGE-SHAPE asks a suite for no interface');
  t(packageShapeErrors('x', null, env, 'library').length === 1, 'G-PACKAGE-SHAPE catches a missing package.json');
}
