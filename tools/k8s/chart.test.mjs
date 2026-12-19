// The chart's security properties (docs/standards/kubernetes.md, «What keeps it safe»), read from what helm renders for
// each profile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { CHART } from './kube.mjs';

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
