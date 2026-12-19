// The cluster itself: one k3s node in Docker (k3d), its registry, and its data volume. The cluster is disposable and
// the data is not: production's files live in the Docker volume `fleet-k8s-data`, so a cluster made again finds them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLUSTER, CONTEXT, Failure, KUBECONFIG, ROOT, git, kubectl, run } from './kube.mjs';

export const REGISTRY = 'k3d-fleet-registry';
/** The registry as this computer pushes to it (the cluster pulls from image.registry in the chart's values). */
export const REGISTRY_HOST = '127.0.0.1:5111';
export const DATA_VOLUME = 'fleet-k8s-data';
export const SERVER = `${CONTEXT}-server-0`;
export const PROD_PORT = 7300;
/** Test environments: this computer's port 7500 + n is the cluster's NodePort 30500 + n. */
export const ENV_PORTS = { first: 7500, nodePort: 30500, count: 32 };

const docker = (args, opts) => run('docker', args, opts);
const exists = (kind, name) => { try { docker([kind, 'inspect', name]); return true; } catch { return false; } };

/** `prodPort`: where production answers on 127.0.0.1 (another one to rehearse beside a live hub). */
export function clusterUp({ prodPort = PROD_PORT, work = path.join(os.homedir(), 'fleet-work') } = {}) {
  if (!exists('container', REGISTRY)) run('k3d', ['registry', 'create', 'fleet-registry', '--port', REGISTRY_HOST], { show: true });
  docker(['update', '--restart', 'unless-stopped', REGISTRY]);
  docker(['volume', 'create', DATA_VOLUME]);
  fs.mkdirSync(work, { recursive: true });
  if (exists('container', SERVER)) {
    docker(['start', SERVER]);
  } else {
    const last = ENV_PORTS.count - 1;
    run('k3d', ['cluster', 'create', CLUSTER, '--no-lb', '--servers', '1', '--registry-use', `${REGISTRY}:5111`, '--api-port', '127.0.0.1:6560',
      '--volume', `${DATA_VOLUME}:/fleet-data@server:0`, '--volume', `${work}:/fleet-work@server:0`,
      '--port', `127.0.0.1:${prodPort}:30300@server:0:direct`,
      '--port', `127.0.0.1:${ENV_PORTS.first}-${ENV_PORTS.first + last}:${ENV_PORTS.nodePort}-${ENV_PORTS.nodePort + last}@server:0:direct`,
      '--k3s-arg', '--disable=traefik,servicelb,metrics-server@server:0',
      // Never the owner's default kubeconfig: it points at other clusters.
      '--kubeconfig-update-default=false', '--kubeconfig-switch-context=false', '--wait', '--timeout', '180s'], { show: true });
  }
  fs.mkdirSync(path.dirname(KUBECONFIG), { recursive: true });
  fs.writeFileSync(KUBECONFIG, run('k3d', ['kubeconfig', 'get', CLUSTER]), { mode: 0o600 });
  // The node's seccomp profile, where the kubelet looks for Localhost profiles.
  docker(['exec', SERVER, 'mkdir', '-p', '/var/lib/kubelet/seccomp/fleet']);
  docker(['exec', '-i', SERVER, 'sh', '-c', 'cat > /var/lib/kubelet/seccomp/fleet/seccomp-chrome.json'], { input: fs.readFileSync(path.join(ROOT, 'deploy/docker/seccomp-chrome.json')) });
  kubectl(['wait', '--for=condition=Ready', 'node', '--all', '--timeout=120s']);
}

/** Is an image with this tag in the registry already? */
async function pushed(name, tag) {
  const r = await fetch(`http://${REGISTRY_HOST}/v2/${name}/manifests/${tag}`, { method: 'HEAD', headers: { accept: 'application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json' } })
    .catch(() => { throw new Failure(`the registry at ${REGISTRY_HOST} does not answer: npm run k8s -- cluster up`); });
  return r.status === 200;
}

/** Builds and pushes the hub and node images of `sha` under `tag`, unless the registry has them. */
export async function ensureImages(sha, tag, cwd) {
  const missing = [];
  for (const role of ['hub', 'node']) if (!(await pushed(`fleet-${role}`, tag))) missing.push(role);
  if (!missing.length) return;
  console.log(`building the image ${tag} (${missing.join(', ')}): only when the keeper, the protocol, the dependencies or deploy/docker change`);
  // The Dockerfile builds from a real clone (a worktree's .git is a file), at exactly this commit.
  const ctx = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-image-'));
  const ref = `refs/fleet-env/${sha}`;
  git(['update-ref', ref, sha], { cwd });
  try {
    git(['init', '-q', '-b', 'main', ctx]);
    git(['fetch', '-q', '--no-tags', git(['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd }), `${ref}:refs/heads/build`], { cwd: ctx });
    git(['checkout', '-q', 'build'], { cwd: ctx });
    for (const role of missing) {
      const name = `${REGISTRY_HOST}/fleet-${role}:${tag}`;
      docker(['build', '-q', '-f', path.join(ctx, 'deploy/docker/Dockerfile'), '--target', role, '-t', name, ctx], { show: true });
      docker(['push', '-q', name], { show: true });
    }
  } finally {
    git(['update-ref', '-d', ref], { cwd });
    fs.rmSync(ctx, { recursive: true, force: true });
  }
}
