// The chart's security properties (docs/standards/kubernetes.md, «What keeps it safe») and the settings it hands on, read from
// what helm renders for each profile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHART, ROOT } from './kube.mjs';

const found = spawnSync('helm', ['version'], { stdio: 'ignore' }).status === 0;
// Local CI's image and GitHub's runners have helm: there, its absence is a failure, not a skip.
const skip = !found && !process.env.CI ? 'helm is not installed' : false;

/** The rendered objects of one kind, as text blocks by name (`helm template` writes `---` between objects). */
function render(profile, ...set) {
  const r = spawnSync('helm', ['template', 'fleet', CHART, '-f', path.join(CHART, `values-${profile}.yaml`), '--set', 'image.hub=sha256:h', '--set', 'image.node=sha256:n', ...set.flatMap((s) => ['--set', s])], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return Object.fromEntries(r.stdout.split(/^---$/m).filter((d) => /^kind:/m.test(d)).map((d) => [`${/^kind: (\S+)/m.exec(d)[1]}/${/^ {2}name: (\S+)/m.exec(d)[1]}`, d]));
}

test('Fleet\'s own containers: never root, no privilege to gain, no cluster credential', { skip }, () => {
  for (const profile of ['prod', 'env']) {
    const o = render(profile);
    for (const name of ['Deployment/hub', 'Deployment/node']) {
      assert.match(o[name], /runAsNonRoot: true/, `${profile} ${name}`);
      assert.match(o[name], /allowPrivilegeEscalation: false, capabilities: \{ drop: \[ALL\]/, `${profile} ${name}`);
      assert.match(o[name], /type: Recreate/, 'two copies would share one SQLite file');
    }
    assert.match(o['Deployment/hub'], /type: RuntimeDefault/);
    assert.match(o['Deployment/node'], /localhostProfile: fleet\/seccomp-chrome\.json/);
    for (const d of Object.entries(o).filter(([k]) => k.startsWith('Deployment/'))) {
      assert.match(d[1], /automountServiceAccountToken: false/, d[0]);
      assert.match(d[1], /enableServiceLinks: false/, d[0]);
      assert.doesNotMatch(d[1], /privileged: true|hostNetwork|hostPID/, d[0]);
    }
  }
});

test('the stores are the hub\'s alone, and only the hub has a published port', { skip }, () => {
  for (const o of [render('prod'), render('env', 'stores.enabled=true', 'hub.nodePort=30500')]) {
    assert.match(o['NetworkPolicy/stores-for-the-hub-only'], /from: \[\{ podSelector: \{ matchLabels: \{ app: hub \} \} \}\]/);
    for (const s of ['mongo', 'postgres']) {
      assert.match(o[`Deployment/${s}`], /labels: \{ app: \w+, store: "true" \}/);
      assert.doesNotMatch(o[`Service/${s}`], /NodePort/);
    }
    assert.match(o['Service/hub'], /type: NodePort/);
    assert.match(o['NetworkPolicy/this-namespace-only'], /from: \[\{ podSelector: \{\} \}\]/);
    assert.match(o['NetworkPolicy/the-page-from-this-computer'], /except: \[10\.42\.0\.0\/16\]/);
  }
});

test('a test environment: fake-claude, nothing of this computer mounted, walled off, with a quota', { skip }, () => {
  const o = render('env', 'stores.enabled=true');
  const all = Object.values(o).join('\n');
  assert.doesNotMatch(all, /hostPath/);
  assert.doesNotMatch(all, /fleet-secrets/);
  assert.match(o['Deployment/node'], /FLEET_CLAUDE_BIN, value: \/opt\/fake-claude\/claude/);
  for (const net of ['10.0.0.0/8', '100.64.0.0/10', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16']) assert.ok(o['NetworkPolicy/nothing-private'].includes(net), net);
  assert.ok(o['ResourceQuota/one-environment']);
});

test('production: the owner\'s secret, real Claude, data that must exist already', { skip }, () => {
  const o = render('prod');
  const all = Object.values(o).join('\n');
  assert.match(all, /name: fleet-secrets/);
  assert.ok(all.includes('/fleet-hub@sha256:h') && all.includes('/fleet-node@sha256:n'), 'deployed by digest');
  assert.ok(!o['Secret/fleet-dev-secrets']);
  // In-cluster only, http://hub:7300 would cut off a supervisor whose node runs outside it.
  assert.match(o['Deployment/hub'], /name: FLEET_HUB_PUBLIC_URL\n\s+valueFrom:/);
  assert.doesNotMatch(all, /FLEET_CLAUDE_BIN|env-owner-token/);
  for (const d of ['hub', 'node', 'mongo', 'postgres']) assert.ok(o[`Deployment/${d}`].includes(`hostPath: { path: /fleet-data/prod/${d}, type: Directory }`), d);
  assert.doesNotMatch(all, /type: DirectoryOrCreate/, 'missing data must never become an empty Fleet');
});

/** What Compose sets that production's chart does not, and why: a setting that is neither here nor in the chart never arrives. */
const NOT_IN_PROD = {
  'hub FLEET_SUPERVISOR_MAX_WORKERS': 'a worker whose task ended does not stop on a Windows computer yet (N-14, #358), one started outside a task stays, and Lysica can stop none while «drives every worker» is off: such ones would fill it',
  'hub FLEET_REPO_URL': 'the image holds the default, the public repository (deploy/docker/Dockerfile)',
  'node FLEET_REPO_URL': 'the image holds the default, the public repository (deploy/docker/Dockerfile)',
  'node FLEET_BROWSER': 'the image says which browser it installed (deploy/docker/entrypoint.sh)',
};

/** The variables each service of a Compose file is given, as «service NAME». */
function composeEnv(file) {
  const services = fs.readFileSync(path.join(ROOT, 'deploy/docker', file), 'utf8').replaceAll('\r', '').split(/^services:\n/m)[1].split(/^(?=\w)/m)[0];
  return services.split(/^ {2}(?=\w)/m).slice(1).flatMap((s) => {
    const env = /^ {4}environment:\n((?: {6}.*\n)+)/m.exec(s)?.[1] ?? '';
    return [...env.matchAll(/^ {6}- (\w+)/gm)].map((m) => `${/^\w+/.exec(s)[0]} ${m[1]}`);
  });
}
/** The variables a rendered container is given: a plain one with its value, a secret's undefined. */
const chartEnv = (deployment) => Object.fromEntries([...deployment.matchAll(/- (?:\{ )?name: ([A-Z][A-Z0-9_]+)(?:, |\n\s+)(?:value: "?([^"}\n]*)|valueFrom:)/g)].map((m) => [m[1], m[2]?.trim()]));

test('every setting Compose hands to a container reaches production through the chart, or is on the list with its reason', { skip }, () => {
  const o = render('prod');
  const compose = ['compose.master.yml', 'compose.node.yml'].flatMap(composeEnv);
  for (const known of ['hub FLEET_NODE_TOKEN', 'hub FLEET_KEEPER_WATCH_MS', 'mongo MONGO_INITDB_ROOT_USERNAME', 'postgres POSTGRES_DB', 'node FLEET_HUB_URL', 'node FLEET_KEEPER_WATCH_MS']) assert.ok(compose.includes(known), `read from Compose: ${known}`);
  const chart = ['hub', 'node', 'mongo', 'postgres'].flatMap((d) => Object.keys(chartEnv(o[`Deployment/${d}`])).map((name) => `${d} ${name}`));
  assert.deepEqual(compose.filter((v) => !chart.includes(v)).sort(), Object.keys(NOT_IN_PROD).sort());
});

const LIMITS = ['hub FLEET_SUPERVISOR_MAX_WORKERS', 'hub FLEET_SUPERVISOR_STARTS_PER_HOUR', 'hub FLEET_SUPERVISOR_STUDIO_PER_DAY', 'node FLEET_MAX_SESSIONS', 'node FLEET_MAX_MEMORY_MB'];
/** Production's limits (`env`: by «service NAME») that hold nothing: no number, unless it was left out and `left` has the reason; and one on memory so high that the kernel comes first. */
function limitsWrong(env, podMb, left) {
  const number = (v) => /^\d+$/.test(env[v] ?? '');
  // 1 GB for the node itself, its keeper and a release.
  return LIMITS.filter((v) => (number(v) ? v === 'node FLEET_MAX_MEMORY_MB' && podMb - Number(env[v]) < 1024 : env[v] !== undefined || !left[v]));
}

test('production\'s limits are numbers, or left out with a reason, and the one on memory holds before the kernel would end the node and every session with it', { skip }, () => {
  const o = render('prod');
  const env = Object.fromEntries(['hub', 'node'].flatMap((d) => Object.entries(chartEnv(o[`Deployment/${d}`])).map(([name, v]) => [`${d} ${name}`, v])));
  const podMb = Number(/limits:\s+memory: (\d+)Gi/.exec(o['Deployment/node'])[1]) * 1024;
  assert.deepEqual(limitsWrong(env, podMb, NOT_IN_PROD), []);
  // Each limit on its own, with every other one set, the ones production leaves out too.
  const all = { ...Object.fromEntries(LIMITS.filter((v) => NOT_IN_PROD[v]).map((v) => [v, '6'])), ...env };
  for (const v of LIMITS) {
    const { [v]: _, ...without } = all;
    assert.deepEqual([limitsWrong(without, podMb, {}), limitsWrong(without, podMb, { [v]: 'the owner wants none' }), limitsWrong({ ...all, [v]: '8x' }, podMb, { [v]: 'the owner wants none' })], [[v], [], [v]], v);
  }
  assert.deepEqual(limitsWrong({ ...all, 'node FLEET_MAX_MEMORY_MB': String(podMb - 1023) }, podMb, {}), ['node FLEET_MAX_MEMORY_MB']);
});
