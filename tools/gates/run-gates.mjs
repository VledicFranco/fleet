#!/usr/bin/env node
// Fleet's gates: they check the repository without changing anything and fail when a rule is broken.
//   node tools/gates/run-gates.mjs                 every gate
//   node tools/gates/run-gates.mjs --selftest      prove each gate catches what it must
//   node tools/gates/run-gates.mjs --only=G-FCA    just those (comma-separated); --skip=G-X runs the rest
//   node tools/gates/run-gates.mjs --list          the gates and what each protects
// They run on every stop of an agent session that changed something (tools/hooks/stop-gates.mjs), before every push
// (tools/hooks/pre-push) and in local CI (tools/ci-local.sh), which is what lets a commit reach main (CLAUDE.md, Law 7).
//
// Golden rule (CLAUDE.md, Law 1): a red gate is fixed at its root cause, never relaxed. Exceptions live in
// tools/gates/exceptions.json, each with its written reason; that list IS the debt, and it only shrinks.
import { pathToFileURL } from 'node:url';
import { repoFiles } from './checkout.mjs';
import { fcaSelftest, gFca } from './fca.mjs';
import { importsSelftest } from './imports.mjs';
import { usesSelftest } from './uses.mjs';
import { gPackageShape, packageShapeSelftest } from './package-shape.mjs';
import { gPlugin, pluginSelftest } from './plugin.mjs';
import { fileSizeSelftest, gFileSize } from './file-size.mjs';
import { gStyle, styleSelftest } from './style.mjs';
import { gPrivateData, privateDataSelftest } from './private-data.mjs';
import { docsSyncSelftest, gDocsSync } from './docs-sync.mjs';
import { agentToolingSelftest, gAgentTooling } from './agent-tooling.mjs';

/** Each gate: what it protects (for --list) and its run over the checkout's files. */
export const GATES = {
  'G-FCA': { protects: 'the fractal component architecture: interfaces, boundaries, direction, doors, no cycles, headers (docs/standards/architecture.md)', run: gFca },
  'G-PACKAGE-SHAPE': { protects: 'every package is a whole component: name, door, tests, a README with the eight parts', run: gPackageShape },
  'G-PLUGIN': { protects: 'an ability plugs in as one package behind one contract: wired, its halves apart, reaching out only through its context (ADR-017)', run: gPlugin },
  'G-FILE-SIZE': { protects: 'no hand-written source file past 500 lines (ratchet for recorded debt)', run: gFileSize },
  'G-STYLE': { protects: "every sheet takes its lines, corners and scroll bars from the web kit", run: gStyle },
  'G-PRIVATE-DATA': { protects: 'no secret, email, home path or time zone in a public repository', run: gPrivateData },
  'G-DOCS-SYNC': { protects: 'docs/spec.md documents every variable and route, and docs cite paths that exist', run: gDocsSync },
  'G-AGENT-TOOLING': { protects: 'CLAUDE.md opens with the north star and keeps its budget, /auto-* skills, agents that cannot spawn agents, rules by path, settings that never ask', run: gAgentTooling },
};

async function selftest() {
  let failed = 0, passed = 0;
  const t = (ok, what) => { if (ok) passed++; else { failed++; console.log(`✗ ${what}`); } };
  for (const st of [importsSelftest, usesSelftest, fcaSelftest, packageShapeSelftest, pluginSelftest, fileSizeSelftest, styleSelftest, privateDataSelftest, docsSyncSelftest, agentToolingSelftest]) {
    try { await st(t); } catch (e) { failed++; console.log(`✗ ${st.name} threw: ${e.stack ?? e}`); }
  }
  console.log(`gate self-tests: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}

async function run(argv) {
  const pick = (flag) => argv.find((a) => a.startsWith(`--${flag}=`))?.slice(flag.length + 3).split(',').filter(Boolean);
  const only = pick('only'), skip = pick('skip') ?? [];
  // A name that is not a gate is an error, so a typo can never select nothing and pass.
  const unknown = [...(only ?? []), ...skip].filter((g) => !GATES[g]);
  if (unknown.length) { console.log(`unknown gate(s): ${unknown.join(', ')}; gates are ${Object.keys(GATES).join(', ')}`); process.exit(2); }
  const files = repoFiles();
  let failed = 0;
  for (const [name, g] of Object.entries(GATES)) {
    if ((only && !only.includes(name)) || skip.includes(name)) continue;
    let errors;
    try { errors = await g.run(files); } catch (e) { errors = [`the gate itself failed: ${e.stack ?? e}`]; }
    if (errors.length) { failed++; console.log(`✗ ${name}`); for (const e of errors) console.log(`    ${e}`); }
    else console.log(`✓ ${name}`);
  }
  if (failed) { console.log(`\n${failed} gate(s) red. Fix the cause; do not relax the gate (CLAUDE.md, Law 1).`); process.exit(1); }
}

const isMain = import.meta.url === pathToFileURL(process.argv[1] ?? '').href;
if (isMain) {
  const argv = process.argv.slice(2);
  if (argv.includes('--selftest')) await selftest();
  else if (argv.includes('--list')) for (const [name, g] of Object.entries(GATES)) console.log(`${name.padEnd(18)} ${g.protects}`);
  else await run(argv);
}
