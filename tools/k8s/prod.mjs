// The owner's live Fleet (namespace fleet-prod). Two ways to change it, both with a canary and a way back:
//   release  Fleet's code: the keeper's canary (ADR-006), no pod restarts, nothing disconnected.
//   deploy   the image or the chart: rehearsed first in a throwaway environment, then helm, rolled back if not ready.
import fs from 'node:fs';
import path from 'node:path';
import { CHART, Failure, ROOT, git, helm, kubectl, kubeJson } from './kube.mjs';
import { ensureImages, needProdData } from './cluster.mjs';
import { down, helmStatus, imageFlags, inPod, up } from './env.mjs';

export const PROD = 'fleet-prod';
const SECRET = 'fleet-secrets';

/** Whether the chart takes this setting from the secret. */
export const chartReads = (name) => ['hub', 'node', 'stores'].some((f) => new RegExp(`(key" |key: |list [^}]*)"?${name}\\b`).test(fs.readFileSync(path.join(CHART, 'templates', `${f}.yaml`), 'utf8')));

/** The tokens and passwords, from the owner's env file straight into the cluster: kubectl reads it, nothing prints it. */
export function secrets(file) {
  kubectl(['apply', '-f', '-'], { input: JSON.stringify({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: PROD } }) });
  const manifest = kubectl(['-n', PROD, 'create', 'secret', 'generic', SECRET, `--from-env-file=${path.resolve(file)}`, '--dry-run=client', '-o', 'json']);
  kubectl(['apply', '--server-side', '--force-conflicts', '-f', '-'], { input: manifest });
  const names = Object.keys(kubeJson(['-n', PROD, 'get', 'secret', SECRET]).data);
  console.log(`secret ${SECRET}: ${names.length} settings`);
  const unread = names.filter((n) => !chartReads(n));
  if (unread.length) console.log(`not read from there (values-prod.yaml or \`cluster up\` sets them): ${unread.join(', ')}`);
}

/** The command that ends a deploy cut short: back to the revision that ran, never just "the one before" (it may be the failed one). */
export function wayOn(history) {
  // `deployed` is helm's word for the one that runs; a rollback that failed can leave a bad one `superseded`.
  const good = history.findLast((h) => h.status === 'deployed') ?? history.findLast((h) => h.status === 'superseded');
  return good ? `rollback fleet ${good.revision}` : 'uninstall fleet';
}

export async function deploy({ cwd, rehearse = true }) {
  if (git(['status', '--porcelain'], { cwd })) throw new Failure('production is deployed from a commit: commit first');
  const sha = git(['rev-parse', 'HEAD'], { cwd });
  if (git(['rev-parse', '--show-toplevel'], { cwd }) !== git(['rev-parse', '--show-toplevel'], { cwd: ROOT })) throw new Failure("run this command from the checkout it belongs to: the chart is that checkout's");
  git(['fetch', '-q', 'origin', 'main'], { cwd });
  try { git(['merge-base', '--is-ancestor', sha, 'origin/main'], { cwd }); } catch { throw new Failure(`${sha.slice(0, 12)} is not on origin/main: production runs only what is there`); }
  needProdData();
  const was = helmStatus(PROD);
  if (was?.startsWith('pending')) throw new Failure(`an earlier deploy was cut short (${was}), or is running now. Once none is: npm run k8s -- helm ${wayOn(JSON.parse(helm(['history', 'fleet', '-n', PROD, '-o', 'json'])))} -n ${PROD} --wait (the data stays), then deploy again`);
  // By commit, and deployed by digest: an environment's image holds the checkout of whoever built it first.
  const image = await ensureImages(sha, `main-${sha}`, cwd);
  if (rehearse) {
    console.log('rehearsal: the same image and chart in a throwaway environment');
    await up('rehearsal', { cwd, ttl: '30m', stores: true, image });
    down('rehearsal', cwd);
  }
  needProdData(); // again: the build and the rehearsal took minutes
  helm(['upgrade', '--install', 'fleet', CHART, '-n', PROD, '-f', path.join(CHART, 'values-prod.yaml'), ...imageFlags(image), '--atomic', '--timeout', '3m'], { show: true });
  inPod(PROD, ['status']);
}

export const release = (ref = 'origin/main') => inPod(PROD, ['release', ref]);
export const status = () => { kubectl(['-n', PROD, 'get', 'pods'], { show: true }); inPod(PROD, ['status']); };
