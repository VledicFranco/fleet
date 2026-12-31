// The cluster tools' rules that need no cluster: no call can reach another cluster, a snapshot never touches the
// checkout nor carries an ignored file, and only an environment's own namespace is ever deleted for being old.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CONTEXT, KUBECONFIG, ROOT, helmPin, kubectlPin, refuseOtherCluster, run } from './kube.mjs';
import { ENV_PORTS, PROD_PORT, REGISTRY_ARGS, clusterArgs, ensureVolume, madeWith, notAsAsked, prodVolumes } from './cluster.mjs';
import { envName, freeSlot, isExpired, refuseOthers, ttlMs } from './env.mjs';
import { chartReads, publicUrlFlags, settingsWrong, wayOn } from './prod.mjs';
import { IMAGE_INPUTS, snapshot } from './snapshot.mjs';

test('every kubectl and helm call is pinned to Fleet\'s kubeconfig and context', () => {
  for (const pin of [kubectlPin(), helmPin()]) assert.ok(pin.includes(KUBECONFIG) && pin.includes(CONTEXT));
  assert.notEqual(path.basename(KUBECONFIG), 'config', 'never the owner\'s default kubeconfig');
  // Nothing under tools/ starts them but kube.mjs.
  for (const dir of ['k8s', 'ci', 'ops', 'hooks']) {
    for (const f of fs.readdirSync(path.join(ROOT, 'tools', dir)).filter((x) => /\.(mjs|sh)$/.test(x) && !x.endsWith('.test.mjs') && x !== 'kube.mjs')) {
      const text = fs.readFileSync(path.join(ROOT, 'tools', dir, f), 'utf8');
      assert.doesNotMatch(text, /(run|runAsync|spawn|spawnSync|execFile|execFileSync)\(\s*['"`](kubectl|helm)/, `${dir}/${f}`);
    }
  }
});

test('a failure names the command without the pin, which holds the home folder', () => {
  assert.throws(() => run(process.execPath, ['--kubeconfig', KUBECONFIG, '--context', CONTEXT, '-n', 'x', 'get', 'pods']), (e) => /-n x get pods … failed \(9\)/.test(e.message.split('\n')[0]) && !e.message.split('\n')[0].includes('fleet.yaml'));
  assert.throws(() => run(process.execPath, ['-e', 'process.exit(3)']), /-e process\.exit\(3\) … failed \(3\)/);
});

test('a pass-through command cannot undo the pin', () => {
  for (const a of ['--context', '--context=x', '--kubeconfig=/x', '--kube-context', '--server=https://x', '-s', '--token=x', '--cluster']) assert.throws(() => refuseOtherCluster(['kubectl', 'get', 'ns', a]), /only ever reach/, a);
  for (const a of [['-n', '--', 'get', 'ns', '--context=x'], ['get', 'ns', '-Ashttps://x'], ['-Rshttps://x'], ['config', 'set', 'clusters.k3d-fleet.server', 'x'],
    // The verb is taken out before the flags are read: the flag before it then has the -- as its value.
    ['top', '-An', 'pod', '--', '--context=x'], ['-in', 'delete', '--', '--context=x'], ['-A', '--sort-by', 'get', '--', '--context=x']]) assert.throws(() => refuseOtherCluster(['kubectl', ...a]), /only ever reach/, a.join(' '));
  refuseOtherCluster(['kubectl', '-n', 'fleet-env-s', 'get', 'pods', '-ojson', '-lapp=postgres']);
  refuseOtherCluster(['kubectl', '-n', 'x', 'get', 'pods', '--show-labels']);
  refuseOtherCluster(['kubectl', 'exec', 'p', '--', 'curl', '-s', 'http://hub:7300']);
  for (const flag of ['-it', '--container=hub', '-iq', '--command', '--privileged', '-nfleet-env-s']) refuseOtherCluster(['kubectl', 'exec', 'p', flag, '--', 'curl', '-s', 'http://hub:7300']);
  for (const flag of ['-n', '-c', '-itn', '--namespace', '-w', '--conjured', '-iz', '--as']) assert.throws(() => refuseOtherCluster(['kubectl', 'get', 'ns', flag, '--', '--context=x']), /only ever reach/, flag);
});

test('a program reads an open file and writes to one, whole, and its failure is still said', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-run-test-')), bytes = Buffer.from(Array.from({ length: 200_000 }, (_, i) => i % 251));
  try {
    fs.writeFileSync(path.join(dir, 'in'), bytes);
    const stdin = fs.openSync(path.join(dir, 'in'), 'r'), out = fs.openSync(path.join(dir, 'out'), 'wx');
    try {
      // It gives up by itself: given this process's own input instead of the file, it would wait for ever.
      assert.equal(run(process.execPath, ['-e', 'setTimeout(() => process.exit(9), 10_000).unref(); process.stdin.pipe(process.stdout)'], { stdin, out }), '');
      assert.throws(() => run(process.execPath, ['-e', 'console.error("no such database"); process.exit(3)'], { out }), /failed \(3\)\nno such database/);
    } finally { fs.closeSync(stdin); fs.closeSync(out); }
    assert.ok(fs.readFileSync(path.join(dir, 'out')).equals(bytes));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('O-15 AC-3: every port k3d is told to publish is on 127.0.0.1: the hub\'s, the test environments\', the cluster\'s API and its registry\'s', () => {
  const args = [...REGISTRY_ARGS, ...clusterArgs({ prodPort: 7310, volumes: prodVolumes('x'), folder: '/w' })];
  const ports = args.flatMap((a, i) => { const m = /^--(?:api-)?port(?:=(.*))?$/.exec(a); return m ? [m[1] ?? args[i + 1]] : []; });
  for (const p of ports) assert.match(p, /^127\.0\.0\.1:/);
  for (const known of [':5111', ':6560', ':7310:30300@', ':7500-7531:30500-30531@']) assert.ok(ports.some((p) => p.includes(known)), `it finds ${known}`);
  // No other flag publishes one unread, as --registry-create, --config and -p would: a new flag is judged here first.
  assert.deepEqual([...new Set(args.filter((a) => a.startsWith('-')).map((a) => a.split('=')[0]))].sort(), ['--api-port', '--disable', '--k3s-arg', '--kubeconfig-switch-context',
    '--kubeconfig-update-default', '--no-lb', '--port', '--registry-use', '--servers', '--timeout', '--volume', '--wait']);
  // And k3d is started with these arguments, or to read the kubeconfig, and with nothing else.
  const source = fs.readFileSync(path.join(ROOT, 'tools/k8s/cluster.mjs'), 'utf8');
  const calls = ["run('k3d', REGISTRY_ARGS, { show: true });", "run('k3d', clusterArgs({ prodPort, volumes, folder }), { show: true });", "run('k3d', ['kubeconfig', 'get', CLUSTER])"];
  for (const call of calls) assert.equal(source.split(call).length - 1, 1, `once, to the end of its arguments: ${call}`);
  assert.equal(source.split(/['"`]k3d['"`]/).length - 1, calls.length, 'no other call');
});

test('names, times and ports', () => {
  assert.equal(envName('', 'worktree-Fix_The/Thing'), 'fix-the-thing');
  assert.ok(envName('x'.repeat(39) + '--y', '').length <= 40);
  assert.throws(() => envName('', '///'));
  assert.equal(ttlMs('90m'), 5_400_000);
  for (const bad of ['', '8', '0h', '-1h', '8h; rm']) assert.throws(() => ttlMs(bad), bad);
  assert.equal(freeSlot(new Set([30500, 30502])), 1);
  assert.equal(freeSlot(new Set(Array.from({ length: ENV_PORTS.count }, (_, i) => ENV_PORTS.nodePort + i))), null);
});

test('only an environment past its time is removed, never another namespace', () => {
  const ns = (name, labels, at) => ({ metadata: { name, labels, annotations: at ? { 'fleet.local/expires': at } : {} } });
  const env = { 'fleet.local/env': 'true' };
  const past = '2000-01-01T00:00:00Z';
  assert.equal(isExpired(ns('fleet-env-a', env, past), Date.now()), true);
  assert.equal(isExpired(ns('fleet-env-a', env, '2999-01-01T00:00:00Z'), Date.now()), false);
  assert.equal(isExpired(ns('fleet-env-a', env), Date.now()), false, 'no date: kept');
  assert.equal(isExpired(ns('fleet-prod', env, past), Date.now()), false);
  assert.equal(isExpired(ns('fleet-env-a', {}, past), Date.now()), false);
});

test('an environment belongs to the worktree that made it', () => {
  const ns = { metadata: { name: 'fleet-env-a-b', annotations: { 'fleet.local/from': '/w/one' } } };
  refuseOthers(ns, '/w/one');
  refuseOthers(undefined, '/w/one');
  assert.throws(() => refuseOthers(ns, '/w/two'), /another worktree/);
});

test('an environment\'s image is keyed by everything a release does not replace', () => {
  for (const f of ['deploy/docker/Dockerfile', 'packages/keeper/src/x.ts', 'package-lock.json', 'packages/hub/package.json', 'packages/hub/bin/x', 'scripts/fix-node-pty.mjs']) assert.match(f, IMAGE_INPUTS);
  for (const f of ['packages/hub/src/x.ts', 'docs/spec.md', 'scripts/lysica/a.png']) assert.doesNotMatch(f, IMAGE_INPUTS);
});

test('production is deployed by commit and digest, never from an environment\'s image', () => {
  const prod = fs.readFileSync(path.join(ROOT, 'tools/k8s/prod.mjs'), 'utf8');
  assert.match(prod, /ensureImages\(sha, `main-\$\{sha\}`/);
  assert.doesNotMatch(prod, /imageKey/);
});

test('a cluster made for something else is never taken for production, nor the other way round', () => {
  const made = (volumes, port) => madeWith({ HostConfig: { PortBindings: { '30300/tcp': [{ HostPort: String(port) }] } },
    Mounts: [{ Type: 'bind', Destination: '/fleet-work' }, { Type: 'volume', Name: 'x', Destination: '/k3d/images' }, ...Object.entries(volumes).map(([r, Name]) => ({ Type: 'volume', Name, Destination: `/fleet-data/prod/${r}` }))] });
  const prod = { volumes: prodVolumes(), prodPort: PROD_PORT };
  assert.equal(notAsAsked(made(prodVolumes(), PROD_PORT), prod), null);
  assert.match(notAsAsked(made(prodVolumes('rehearsal'), PROD_PORT), prod), /hub data is rehearsal-hub/);
  assert.match(notAsAsked(made(prodVolumes(), PROD_PORT), { ...prod, volumes: prodVolumes('rehearsal') }), /not rehearsal-hub/);
  assert.match(notAsAsked(made({}, PROD_PORT), prod), /missing/);
  assert.match(notAsAsked(made(prodVolumes(), 7310), prod), /port is 7310/);
});

test('no failure of Docker makes cluster up create over or remove a volume', () => {
  const calls = [];
  const docker = (answers) => (args) => { calls.push(args.join(' ')); const a = answers[args[0] === 'run' ? 'run' : args[1]]; if (a instanceof Error) throw a; return a ?? ''; };
  ensureVolume('v', 'hub', docker({ ls: 'other\nv\n' }));
  assert.deepEqual(calls.splice(0), ['volume ls -q'], 'there already: left alone');
  assert.throws(() => ensureVolume('v', 'hub', docker({ ls: new Error('timeout') })), /timeout/);
  assert.deepEqual(calls.splice(0), ['volume ls -q'], 'Docker does not answer: nothing else is tried');
  assert.throws(() => ensureVolume('v', 'hub', docker({ ls: 'vv\n', run: new Error('no image') })), /still root's/);
  assert.ok(!calls.some((c) => / rm /.test(c.replace('--rm', ''))), calls.join('; '));
  for (const f of ['cluster', 'prod', 'env', 'cli']) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, `tools/k8s/${f}.mjs`), 'utf8'), /'volume', '(rm|prune)'/, f);
});

test('a setting production would ignore is named', () => {
  for (const n of ['FLEET_NODE_TOKEN', 'FLEET_OWNER_TOKEN', 'GEMINI_API_KEY', 'FLEET_PG_PASSWORD', 'FLEET_MONGO_PASSWORD', 'FLEET_HUB_PUBLIC_URL', 'FLEET_RELEASE_BRANCH', 'FLEET_DOMAINS']) assert.equal(chartReads(n), true, n);
  for (const n of ['FLEET_PORT', 'FLEET_WORK', 'FLEET_MONGO_USER', 'FLEET_NODE_NAME', 'FLEET_NODE', 'API_TOKEN', 'NODE_TOKEN']) assert.equal(chartReads(n), false, n);
});

test('settings that would break production are refused by name, never with their value', () => {
  const data = (o) => Object.fromEntries(Object.entries({ FLEET_NODE_TOKEN: 't', FLEET_MONGO_PASSWORD: 'm', FLEET_PG_PASSWORD: 'p', ...o }).map(([k, v]) => [k, Buffer.from(v).toString('base64')]));
  assert.deepEqual(settingsWrong(data({ FLEET_PG_USER: 'fleet', FLEET_HUB_ALLOWED_HOSTS: '' })), []);
  for (const v of ['"hunter2"', "'hunter2'", 'hunter2 # mine']) assert.match(settingsWrong(data({ FLEET_PG_PASSWORD: v })).join(), /^FLEET_PG_PASSWORD has quotes(?!.*hunter2)/, v);
  assert.match(settingsWrong(data({ FLEET_MONGO_USER: 'hunter2' })).join(), /^FLEET_MONGO_USER is not fleet(?!.*hunter2)/);
  assert.equal(settingsWrong({}).length, 3);
  assert.deepEqual(publicUrlFlags(data({ FLEET_HUB_PUBLIC_URL: 'http://127.0.0.1:7300' })), []);
  for (const none of [{}, { FLEET_HUB_PUBLIC_URL: '' }]) assert.deepEqual(publicUrlFlags(data(none)), ['--set', 'hub.publicUrl=http://hub:7300']);
});

test('after a deploy cut short, the way on is the newest revision that ran', () => {
  const h = (...s) => s.map((status, i) => ({ revision: i + 1, status }));
  assert.equal(wayOn(h('superseded', 'deployed', 'pending-upgrade')), 'rollback fleet 2');
  assert.equal(wayOn(h('superseded', 'failed', 'pending-rollback')), 'rollback fleet 1', 'not the failed one before it');
  assert.equal(wayOn(h('deployed', 'superseded', 'failed', 'pending-upgrade')), 'rollback fleet 1', 'the one that runs');
  assert.equal(wayOn(h('pending-install')), 'uninstall fleet');
});

test('the cleanup job deletes what expired and nothing else, and the cluster holds it to environments', { skip: process.platform === 'win32' && 'needs sh and awk' }, () => {
  const yaml = fs.readFileSync(path.join(ROOT, 'tools/k8s/cleanup.yaml'), 'utf8');
  assert.match(yaml, /failurePolicy: Fail/);
  assert.match(yaml, /startsWith\('fleet-env-'\)/);
  assert.match(yaml, /validationActions: \[Deny\]/);
  const script = yaml.split('                - |\n')[1].replace(/^ {18}/gm, '');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-cleanup-test-'));
  try {
    fs.writeFileSync(path.join(dir, 'kubectl'), `#!/bin/sh
case "$1" in
get) printf 'fleet-env-old 2000-01-01T00:00:00.000Z\\nfleet-env-new 2999-01-01T00:00:00.000Z\\nfleet-env-undated \\n' ;;
delete) echo "$3" >> "${dir}/deleted" ;;
esac
`, { mode: 0o755 });
    const run = spawnSync('sh', ['-c', script.replaceAll('/tmp/all', path.join(dir, 'all'))], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(fs.readFileSync(path.join(dir, 'deleted'), 'utf8'), 'fleet-env-old\n');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a snapshot holds edits and new files, not ignored ones, and leaves the checkout and its index alone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-snap-test-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    g('init', '-q'); g('config', 'user.name', 'x'); g('config', 'user.email', 'someone@example.com');
    fs.writeFileSync(path.join(dir, '.gitignore'), '.env\n');
    fs.writeFileSync(path.join(dir, 'a'), '1\n');
    g('add', '.'); g('commit', '-qm', 'one');
    const head = g('rev-parse', 'HEAD');
    assert.deepEqual({ ...snapshot(dir), top: '' }, { sha: head, dirty: false, top: '' }, 'clean: HEAD itself');
    fs.writeFileSync(path.join(dir, 'a'), '2\n');
    fs.writeFileSync(path.join(dir, 'new'), 'n\n');
    fs.writeFileSync(path.join(dir, '.env'), 'SECRET=1\n');
    const before = g('status', '--porcelain');
    const s = snapshot(dir);
    assert.equal(s.dirty, true);
    assert.deepEqual(g('ls-tree', '--name-only', s.sha).split('\n').sort(), ['.gitignore', 'a', 'new']);
    assert.equal(g('show', `${s.sha}:a`), '2');
    assert.equal(g('rev-parse', 'HEAD'), head);
    assert.equal(g('status', '--porcelain'), before);
    assert.equal(snapshot(dir).sha, s.sha, 'the same files are the same commit');
    g('add', '.'); g('commit', '-qm', 'two');
    assert.equal(g('rev-parse', 'HEAD^{tree}'), g('rev-parse', `${s.sha}^{tree}`), 'committing them gives the tree that was verified');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
