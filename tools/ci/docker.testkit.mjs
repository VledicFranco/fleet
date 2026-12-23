// Test support for the runner's tests: a made-up repository with a package-lock and browser specs, and a `docker` that is
// a stand-in, first on the PATH. A lane's container there runs nothing: it answers each check as the commit it was given
// says, red when a line of a file under the commit's `red/` names a test file the check runs, or its command.
// `<name> if <path>...` is red only in a commit that also has those paths; `<name> once`, only the first time any lane
// runs it; `<spec> gone`: its tests are in the list and in no shard's report. The unit lane says it was held to one core. No real
// Docker, no real test.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempRepo } from '../hooks/temp-repo.testkit.mjs';

/** The stand-in is an sh script that node runs: Windows starts no such file by the name `docker`. */
export const NO_STAND_IN = process.platform === 'win32' && 'the docker stand-in is an sh script';

const DOCKER = `#!/usr/bin/env node
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const args = process.argv.slice(2);
const log = (o) => fs.appendFileSync(process.env.STAND_IN_LOG, JSON.stringify(o) + '\\n');
const name = args[args.indexOf('--name') + 1];
if (args[0] === 'ps' || args[0] === 'image' || args[0] === 'rm') { if (args[0] === 'rm') log({ rm: args.slice(2) }); process.exit(0); }
if (args[0] === 'inspect') { console.log(process.env.STAND_IN_RUNNING ?? 'true'); process.exit(0); }
if (args[0] !== 'run') { console.error('not stood in for: ' + args.join(' ')); process.exit(1); }
if (args.at(-1) === 'hostname; exec cat') { log({ turn: name }); if (process.env.STAND_IN_ON_TURN) require('node:child_process').execSync(process.env.STAND_IN_ON_TURN); console.log('turn-box'); process.stdin.resume(); process.stdin.on('end', () => process.exit(0)); }
else {
  let script = '';
  process.stdin.on('data', (d) => { script += d; }).on('end', () => {
    const sha = /--detach ([0-9a-f]{40})/.exec(script)[1];
    const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const files = git('ls-tree', '-r', '--name-only', sha).split('\\n').filter(Boolean);
    const before = fs.readFileSync(process.env.STAND_IN_LOG, 'utf8');
    const lines = files.filter((f) => f.startsWith('red/')).flatMap((f) => git('show', sha + ':' + f).split('\\n').filter(Boolean)).map((l) => /^(.*?)(?: (if|once|gone)(?: (.*))?)?$/.exec(l));
    const gone = lines.filter(([, , when]) => when === 'gone').map(([, t]) => 'packages/e2e/' + t);
    const red = lines.filter(([, , when]) => when !== 'gone')
      .filter(([, t, when, paths]) => (when === 'if' ? paths.split(' ').every((p) => files.includes(p)) : when !== 'once' || !before.includes('"hit":"' + t + '"'))).map(([, t]) => t);
    log({ lane: name.replace(/^fleet-ci-run-[0-9a-z]+-[0-9a-z]+-/, ''), sha, shares: args.includes('--cpu-shares'), label: args[args.indexOf('--label') + 1], script });
    for (const m of script.matchAll(/^printf '\\\\n@@(\\w+) start (\\d+)\\\\n'; (.*)$/gm)) {
      const [, nonce, i, rest] = m;
      const own = / bash -c 'npm test/.test(rest) ? 'packages/' : / bash -c 'npm run test:tools/.test(rest) ? 'tools/' : null;
      const some = [...rest.matchAll(/--some=(\\S+?)(?=[ '])/g)].map((x) => x[1]);
      const hit = [...new Set(red)].filter((r) => (own && r.includes('.test.') ? r.startsWith(own) && (!some.length || some.includes(r)) : rest.includes(r)));
      const specs = [...rest.matchAll(/ tests\\/([\\w-]+\\.spec\\.ts)/g)].map((x) => 'packages/e2e/tests/' + x[1]);
      const listed = rest.includes('--list') ? files.filter((f) => f.startsWith('packages/e2e/tests/') && f.endsWith('.spec.ts')) : specs.filter((f) => !gone.includes(f));
      const report = rest.includes('/tmp/tests-report.json') ? { red: hit.filter((r) => r.includes('.test.')) }
        : { tests: Object.fromEntries(listed.map((f) => [f, ['3:' + f]])), seconds: Object.fromEntries(listed.map((f) => [f + ':3', 1])), serial: [], skipped: {}, red: hit.filter((r) => r.includes('.spec.')).map((r) => 'packages/e2e/' + r) };
      for (const h of hit) log({ hit: h });
      console.log('\\n@@' + nonce + ' start ' + i + '\\n' + hit.map((r) => '✘ ' + r + ': is red\\n').join('') + '\\n@@' + nonce + ' end ' + i + ' ' + (hit.length ? 1 : 0) + ' 1000');
      if (rest.includes(' report ' + i + ' ')) console.log('@@' + nonce + ' report ' + i + ' ' + JSON.stringify(report));
    }
    const nonce = /@@(\\w+) peak/.exec(script)[1];
    console.log('\\n@@' + nonce + ' peak 5000000\\n@@' + nonce + ' cpu ' + (name.endsWith('-unit') ? '100000' : 'max') + ' 100000 2000000');
  });
}
`;

/**
 * `red`: what is red in the first commit. `commit(files)` adds one where the repository stands and returns it; `run(script,
 * args)` runs a tools/ci script of this checkout there, or the one at an absolute path. `STAND_IN_ON_TURN`, a command,
 * runs as a run gets its turn; `STAND_IN_RUNNING=false`: every turn is lost by the time a run looks.
 */
export function dockerRepo(red = []) {
  const r = tempRepo();
  // main's own runner, which stack.mjs takes from there: this checkout's.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const tools = Object.fromEntries(['ci', 'k8s'].flatMap((d) => fs.readdirSync(path.join(here, '..', d)).filter((f) => /^[\w-]+\.mjs$|^Dockerfile$/.test(f)).map((f) => [`tools/${d}/${f}`, fs.readFileSync(path.join(here, '..', d, f), 'utf8')])));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-ci-docker-test-'));
  fs.writeFileSync(path.join(bin, 'docker'), DOCKER, { mode: 0o755 });
  const log = path.join(bin, 'log');
  fs.writeFileSync(log, '');
  const commit = (files, message = 'change') => {
    for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(r.dir, f)), { recursive: true }); fs.writeFileSync(path.join(r.dir, f), text); }
    r.g('add', '-A');
    r.g('commit', '-q', '-m', message);
    return r.g('rev-parse', 'HEAD').trim();
  };
  const first = commit({ 'package.json': '{"name":"x","private":true}\n', 'package-lock.json': JSON.stringify({ name: 'x', lockfileVersion: 3, packages: { 'node_modules/@playwright/test': { version: '1.0.0' } } }),
    'packages/e2e/tests/a.spec.ts': '', 'packages/e2e/tests/b.spec.ts': '', 'packages/hub/src/x.test.ts': '', 'tools/y.test.mjs': '', 'red/first': red.join('\n'), ...tools }, 'the repository');
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, STAND_IN_LOG: log };
  delete env.NODE_TEST_CONTEXT;
  delete env.FLEET_CI_NO_WAIT;
  // Not waited on: the tests of a file run side by side.
  const run = (script, args, more = {}) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.resolve(here, script), ...args], { cwd: r.dir, env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
    let out = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, out }));
  });
  const ci = path.join(r.dir, '.git', 'fleet-ci');
  const lines = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { ...r, first, commit, run, record: (sha) => JSON.parse(fs.readFileSync(path.join(ci, `${r.g('rev-parse', `${sha}^{tree}`).trim()}.json`), 'utf8')),
    runs: () => lines(path.join(ci, 'runs.jsonl')), docker: () => lines(log), done: () => { r.done(); fs.rmSync(bin, { recursive: true, force: true }); } };
}
