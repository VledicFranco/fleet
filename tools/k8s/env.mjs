// Test environments: one namespace each, with a hub, a node running fake-claude and (on request) the datastores. The
// code under test arrives as a release through the keeper's canary, the same path production uses.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CHART, Failure, ROOT, git, helm, kubeJson, kubectl } from './kube.mjs';
import { ENV_PORTS, ensureImages } from './cluster.mjs';
import { imageKey, sendCommit, snapshot } from './snapshot.mjs';

const PREFIX = 'fleet-env-';
const EXPIRES = 'fleet.local/expires';
const CONFIG = 'fleet.local/config';
const FROM = 'fleet.local/from';

/** A name a namespace accepts: the one given, else the worktree's branch. */
export function envName(given, branch) {
  const n = (given || branch || '').toLowerCase().replace(/^worktree-/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  if (!n) throw new Failure('name the environment: npm run k8s -- env up <name>');
  return n;
}
export const currentName = (given, cwd) => envName(given, given ? '' : git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd }));

/** "90m", "8h" or "2d" in ms. */
export function ttlMs(text) {
  const m = /^([1-9]\d{0,3})([mhd])$/.exec(text);
  if (!m) throw new Failure(`not a duration: ${text} (90m, 8h, 2d)`);
  return Number(m[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]];
}

/** The first free port number n, given the NodePorts in use; null when every one is taken. */
export function freeSlot(used) {
  for (let n = 0; n < ENV_PORTS.count; n++) if (!used.has(ENV_PORTS.nodePort + n)) return n;
  return null;
}

/** Only namespaces this tool made are ever deleted: the prefix and the label both. */
export const isExpired = (ns, now) => ns.metadata.name.startsWith(PREFIX) && ns.metadata.labels?.['fleet.local/env'] === 'true'
  && Date.parse(ns.metadata.annotations?.[EXPIRES] ?? '') < now;

const namespaces = () => kubeJson(['get', 'ns', '-l', 'fleet.local/env=true']).items;
const services = () => kubeJson(['get', 'svc', '-A', '-l', 'app.kubernetes.io/managed-by=Helm']).items;
export const portOf = (ns) => {
  try { return kubeJson(['-n', ns, 'get', 'svc', 'hub']).spec.ports[0].nodePort - ENV_PORTS.nodePort + ENV_PORTS.first; } catch { return null; }
};

/** Removes the environments whose time is up; returns every environment. */
export function gc() {
  const all = namespaces();
  for (const ns of all.filter((n) => !n.metadata.deletionTimestamp && isExpired(n, Date.now()))) {
    console.log(`removing ${ns.metadata.name}: it expired`);
    kubectl(['delete', 'ns', ns.metadata.name, '--wait=false']);
    ns.metadata.deletionTimestamp = new Date().toISOString();
  }
  return all;
}

export function inPod(ns, args, opts = {}) {
  return kubectl(['-n', ns, 'exec', '-i', 'deploy/hub', '--', 'node', '--input-type=module', '-', ...args], { input: fs.readFileSync(path.join(ROOT, 'tools/k8s/in-pod.mjs')), show: true, ...opts });
}

/** Creates the environment or brings it up to date with the worktree: one command for both. */
export async function up(given, { cwd, ttl = '8h', stores = false, seed = false }) {
  const t0 = Date.now();
  const name = currentName(given, cwd);
  const ns = PREFIX + name;
  const all = gc();
  const snap = snapshot(cwd);
  const tag = imageKey(snap.sha, snap.top);
  await ensureImages(snap.sha, tag, snap.top);
  const found = all.find((n) => n.metadata.name === ns);
  if (found?.metadata.deletionTimestamp) kubectl(['wait', '--for=delete', `ns/${ns}`, '--timeout=90s']);
  const expires = new Date(Date.now() + ttlMs(ttl)).toISOString();
  // What helm would apply. The same as last time: only the code changed, so helm has nothing to do.
  const config = chartHash([tag, String(stores)]);
  const same = found && !found.metadata.deletionTimestamp && found.metadata.annotations?.[CONFIG] === config;
  if (same) kubectl(['annotate', '--overwrite', 'ns', ns, `${EXPIRES}=${expires}`]);
  else install(ns, { tag, stores, expires, from: path.basename(snap.top), config });
  await Promise.all(['hub', 'node'].map((d) => sendCommit(ns, d, snap.sha, snap.top)));
  inPod(ns, ['release', snap.sha]);
  if (seed) inPod(ns, ['seed']);
  console.log(`\n${name}  http://127.0.0.1:${portOf(ns)}  ${snap.sha.slice(0, 12)}${snap.dirty ? ' (with uncommitted edits)' : ''}, until ${expires}  [${((Date.now() - t0) / 1000).toFixed(1)} s]`);
}

/** The chart's files and the settings given to it, as one hash. */
function chartHash(settings) {
  const h = crypto.createHash('sha256').update(settings.join('\n'));
  for (const f of fs.readdirSync(CHART, { recursive: true }).map(String).sort()) {
    const full = path.join(CHART, f);
    if (fs.statSync(full).isFile()) h.update(f).update(fs.readFileSync(full));
  }
  return h.digest('hex').slice(0, 16);
}

/** The namespace and the chart in it. The config annotation is written last: an install cut short is done again. */
function install(ns, { tag, stores, expires, from, config }) {
  kubectl(['apply', '-f', '-'], { input: JSON.stringify({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: ns,
    labels: { 'fleet.local/env': 'true', 'pod-security.kubernetes.io/enforce': 'baseline' },
    annotations: { [EXPIRES]: expires, [FROM]: from } } }) });
  for (let attempt = 1; ; attempt++) {
    const port = portOf(ns);
    const used = new Set(services().flatMap((s) => s.spec.ports.map((p) => p.nodePort)));
    const slot = port === null ? freeSlot(used) : port - ENV_PORTS.first;
    if (slot === null) throw new Failure(`all ${ENV_PORTS.count} environments are in use: npm run k8s -- env ls, then env down <name>`);
    try {
      helm(['upgrade', '--install', 'fleet', CHART, '-n', ns, '-f', path.join(CHART, 'values-env.yaml'), '--set', `image.tag=${tag}`, '--set', `hub.nodePort=${ENV_PORTS.nodePort + slot}`, '--set', `stores.enabled=${stores}`, '--wait', '--timeout', '5m']);
      break;
    } catch (e) {
      // Two environments created in the same second can pick the same port: the cluster refuses the second one.
      if (attempt === 3 || !/already allocated/.test(e.message)) throw e;
    }
  }
  kubectl(['annotate', '--overwrite', 'ns', ns, `${CONFIG}=${config}`]);
}

export function down(given, cwd) {
  const ns = PREFIX + currentName(given, cwd);
  if (!namespaces().some((n) => n.metadata.name === ns)) throw new Failure(`no such environment: ${ns.slice(PREFIX.length)}`);
  kubectl(['delete', 'ns', ns, '--wait=false']);
  console.log(`${ns.slice(PREFIX.length)}: removed`);
}

export function ls() {
  const all = gc().filter((n) => !n.metadata.deletionTimestamp);
  if (!all.length) console.log('no environments (npm run k8s -- env up)');
  for (const n of all) console.log(`${n.metadata.name.slice(PREFIX.length).padEnd(32)} http://127.0.0.1:${portOf(n.metadata.name)}  from ${n.metadata.annotations[FROM]}, until ${n.metadata.annotations[EXPIRES]}`);
}
export const namespaceOf = (given, cwd) => PREFIX + currentName(given, cwd);
