// The cluster itself: one k3s node in Docker (k3d), its registry, and production's data. The cluster is disposable and
// the data is not: it lives in Docker volumes, so a cluster made again finds it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempRef } from './snapshot.mjs';
import { CLUSTER, CONTEXT, Failure, KUBECONFIG, ROOT, git, kubectl, run } from './kube.mjs';

export const REGISTRY = 'k3d-fleet-registry';
/** The registry as this computer pushes to it (the cluster pulls from image.registry in the chart's values). */
export const REGISTRY_HOST = '127.0.0.1:5111';
/**
 * Production's volumes, by the names Docker Compose gives them (deploy/docker/): a computer moves between the two
 * without copying anything, the accounts' Claude logins included (P-3). `prefix`: other ones, to rehearse.
 */
export const prodVolumes = (prefix) => (prefix
  ? Object.fromEntries(['hub', 'node', 'mongo', 'postgres'].map((n) => [n, `${prefix}-${n}`]))
  : { hub: 'fleet-master_fleet-hub-data', node: 'fleet-node_fleet-node-data', mongo: 'fleet-master_fleet-mongo-data', postgres: 'fleet-master_fleet-pg-data' });
export const PROD_DATA = '/fleet-data/prod';
export const SERVER = `${CONTEXT}-server-0`;
export const PROD_PORT = 7300;
/** Test environments: this computer's port 7500 + n is the cluster's NodePort 30500 + n. */
export const ENV_PORTS = { first: 7500, nodePort: 30500, count: 32 };

const docker = (args, opts) => run('docker', args, opts);
/** Asked as a list, which fails when Docker does: an `inspect` that fails would read as "not there". */
const exists = (kind, name, ask = docker) => ask(kind === 'volume' ? ['volume', 'ls', '-q'] : ['ps', '-a', '--format', '{{.Names}}']).split(/\r?\n/).includes(name);

/**
 * Makes a volume that is not there, empty and its user's, and says so: production would start empty on it. Nothing here
 * ever removes a volume: production's hold the only copy of the vault and the accounts' logins.
 */
export function ensureVolume(name, role, ask = docker) {
  if (exists('volume', name, ask)) return;
  const uid = role === 'hub' || role === 'node' ? 1000 : 999;
  const chown = ['run', '--rm', '--mount', `type=volume,source=${name},target=/v`, 'pgvector/pgvector:pg17', 'chown', `${uid}:${uid}`, '/v'];
  try { ask(['volume', 'create', name]); ask(chown); } catch (e) {
    throw new Failure(`the volume ${name} may be new and still root's. Run this, then cluster up again: docker ${chown.join(' ')}\n${e.message}`);
  }
  console.log(`made the volume ${name}, empty: production's ${role} starts from nothing`);
}

/** What a cluster was made with, read from `docker inspect`: its volumes by role, and production's port. */
export function madeWith(inspected) {
  const volumes = Object.fromEntries(inspected.Mounts.filter((m) => m.Type === 'volume' && m.Destination.startsWith(`${PROD_DATA}/`)).map((m) => [m.Destination.slice(PROD_DATA.length + 1), m.Name]));
  return { volumes, prodPort: Number(inspected.HostConfig.PortBindings?.['30300/tcp']?.[0]?.HostPort) };
}
const current = () => madeWith(JSON.parse(docker(['inspect', SERVER]))[0]);

/** Why a cluster that exists is not the one asked for; null when it is. Docker cannot change either afterwards. */
export function notAsAsked(made, { volumes, prodPort }) {
  const wrong = Object.entries(volumes).filter(([role, name]) => made.volumes[role] !== name).map(([role, name]) => `its ${role} data is ${made.volumes[role] ?? 'missing'}, not ${name}`);
  if (made.prodPort !== prodPort) wrong.push(`production's port is ${made.prodPort}, not ${prodPort}`);
  return wrong.length ? wrong.join('; ') : null;
}

/** Throws unless the cluster holds production's own volumes and nothing else has them open. */
export function needProdData() {
  const made = current();
  const wrong = notAsAsked(made, { volumes: prodVolumes(), prodPort: made.prodPort });
  if (wrong) throw new Failure(`this cluster was not made for production (${wrong}): k3d cluster delete fleet, then cluster up`);
  refuseSharedData(made);
}

/** Two databases on the same files destroy them. */
function refuseSharedData(made) {
  const others = [...new Set(Object.values(made.volumes).flatMap((n) => docker(['ps', '--filter', `volume=${n}`, '--format', '{{.Names}}']).split('\n').filter((x) => x && x !== SERVER)))];
  if (others.length) throw new Failure(`the cluster's data is in use by ${others.join(', ')}, and two databases on the same files destroy them. Stop the Docker Compose deployment first (docs/standards/kubernetes.md, «Moving from Docker Compose»)`);
}

/**
 * What k3d is told, as data, so that a test reads every port it publishes without making a cluster (O-15). Each is on
 * 127.0.0.1: Fleet's page has no password, so whoever reaches it is the owner (ADR-013, the threat model's TM-3), and
 * whoever reaches the registry can replace an environment's image.
 */
export const REGISTRY_ARGS = ['registry', 'create', 'fleet-registry', '--port', REGISTRY_HOST];
/** `folder`: this computer's folder that the node's sessions work in. */
export function clusterArgs({ prodPort, volumes, folder }) {
  const last = ENV_PORTS.count - 1;
  return ['cluster', 'create', CLUSTER, '--no-lb', '--servers', '1', '--registry-use', `${REGISTRY}:5111`, '--api-port', '127.0.0.1:6560',
    ...Object.entries(volumes).flatMap(([role, name]) => ['--volume', `${name}:${PROD_DATA}/${role}@server:0`]), '--volume', `${folder}:/fleet-work@server:0`,
    '--port', `127.0.0.1:${prodPort}:30300@server:0:direct`,
    '--port', `127.0.0.1:${ENV_PORTS.first}-${ENV_PORTS.first + last}:${ENV_PORTS.nodePort}-${ENV_PORTS.nodePort + last}@server:0:direct`,
    '--k3s-arg', '--disable=traefik,servicelb,metrics-server@server:0',
    // Never the owner's default kubeconfig: it points at other clusters.
    '--kubeconfig-update-default=false', '--kubeconfig-switch-context=false', '--wait', '--timeout', '180s'];
}

/** `prodPort`: where production answers on 127.0.0.1 (another one to rehearse beside a live hub). */
export function clusterUp({ prodPort = PROD_PORT, data, work } = {}) {
  const volumes = prodVolumes(data);
  const made = exists('container', SERVER);
  if (made) {
    const wrong = notAsAsked(current(), { volumes, prodPort });
    if (wrong) throw new Failure(`the cluster exists and is another one: ${wrong}. Use it as it is, or k3d cluster delete fleet and run this again (the volumes stay)`);
    if (work) throw new Failure('--work is only read when the cluster is made: k3d cluster delete fleet, then run this again (the volumes stay)');
    // Production's pods start with the cluster.
    refuseSharedData(current());
  }
  if (!exists('container', REGISTRY)) run('k3d', REGISTRY_ARGS, { show: true });
  docker(['update', '--restart', 'unless-stopped', REGISTRY]);
  if (made) {
    docker(['start', SERVER]);
  } else {
    const folder = work ?? path.join(os.homedir(), 'fleet-work');
    fs.mkdirSync(folder, { recursive: true });
    for (const [role, name] of Object.entries(volumes)) ensureVolume(name, role);
    run('k3d', clusterArgs({ prodPort, volumes, folder }), { show: true });
  }
  fs.mkdirSync(path.dirname(KUBECONFIG), { recursive: true });
  fs.writeFileSync(KUBECONFIG, run('k3d', ['kubeconfig', 'get', CLUSTER]), { mode: 0o600 });
  // The node's seccomp profile, where the kubelet looks for Localhost profiles.
  docker(['exec', SERVER, 'mkdir', '-p', '/var/lib/kubelet/seccomp/fleet']);
  docker(['exec', '-i', SERVER, 'sh', '-c', 'cat > /var/lib/kubelet/seccomp/fleet/seccomp-chrome.json'], { input: fs.readFileSync(path.join(ROOT, 'deploy/docker/seccomp-chrome.json')) });
  // A cluster just started refuses calls for some seconds before it can be waited on.
  for (const t0 = Date.now(); ;) {
    try { kubectl(['wait', '--for=condition=Ready', 'node', '--all', '--timeout=60s']); break; } catch (e) {
      if (Date.now() - t0 > 120_000) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
    }
  }
  kubectl(['apply', '-f', path.join(ROOT, 'tools/k8s/cleanup.yaml')]);
}

/** The digest of the registry's image with this tag; null when it has none. */
async function digestOf(name, tag) {
  const r = await fetch(`http://${REGISTRY_HOST}/v2/${name}/manifests/${tag}`, { method: 'HEAD', headers: { accept: 'application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json' } })
    .catch(() => { throw new Failure(`the registry at ${REGISTRY_HOST} does not answer: npm run k8s -- cluster up`); });
  return r.status === 200 ? r.headers.get('docker-content-digest') : null;
}

/** Builds and pushes the hub and node images of `sha` under `tag`, unless the registry has them. Returns their digests. */
export async function ensureImages(sha, tag, cwd) {
  const missing = [];
  for (const role of ['hub', 'node']) if (!(await digestOf(`fleet-${role}`, tag))) missing.push(role);
  if (missing.length) build(sha, tag, cwd, missing);
  return { hub: await digestOf('fleet-hub', tag), node: await digestOf('fleet-node', tag) };
}

function build(sha, tag, cwd, missing) {
  console.log(`building the image ${tag} (${missing.join(', ')}), a few minutes`);
  // The Dockerfile builds from a real clone (a worktree's .git is a file), at exactly this commit.
  const ctx = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-image-'));
  const ref = tempRef(sha);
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
