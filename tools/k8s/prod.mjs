// The owner's live Fleet (namespace fleet-prod). Two ways to change it, both with a canary and a way back:
//   release  Fleet's code: the keeper's canary (ADR-006), no pod restarts, nothing disconnected.
//   deploy   the image or the chart: rehearsed first in a throwaway environment, then helm, rolled back if not ready.
import path from 'node:path';
import { CHART, Failure, git, helm, kubectl, kubeJson, run } from './kube.mjs';
import { DATA_VOLUME, ensureImages } from './cluster.mjs';
import { down, inPod, up } from './env.mjs';
import { imageKey } from './snapshot.mjs';

export const PROD = 'fleet-prod';
const SECRET = 'fleet-secrets';

/** The tokens and passwords, from the owner's env file straight into the cluster: kubectl reads it, nothing prints it. */
export function secrets(file) {
  kubectl(['apply', '-f', '-'], { input: JSON.stringify({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: PROD } }) });
  const manifest = kubectl(['-n', PROD, 'create', 'secret', 'generic', SECRET, `--from-env-file=${path.resolve(file)}`, '--dry-run=client', '-o', 'json']);
  kubectl(['apply', '--server-side', '--force-conflicts', '-f', '-'], { input: manifest });
  console.log(`secret ${SECRET}: ${Object.keys(kubeJson(['-n', PROD, 'get', 'secret', SECRET]).data).length} settings`);
}

/**
 * Production's data folders in the cluster's data volume, made once: empty, or copied from the Docker Compose volumes
 * (ADR-012), which are only read. It never touches data that is already there, nor copies a database still in use.
 */
export function data(from) {
  if (!['compose', 'empty'].includes(from)) throw new Failure('prod data compose | prod data empty');
  const volumes = { hub: 'fleet-master_fleet-hub-data', node: 'fleet-node_fleet-node-data', mongo: 'fleet-master_fleet-mongo-data', postgres: 'fleet-master_fleet-pg-data' };
  const mounts = [];
  if (from === 'compose') {
    const present = run('docker', ['volume', 'ls', '-q']).split('\n');
    for (const [name, v] of Object.entries(volumes)) {
      // A missing one would be made, empty, by docker run.
      if (!present.includes(v)) throw new Failure(`there is no Docker volume ${v}`);
      if (run('docker', ['ps', '-q', '--filter', `volume=${v}`]).trim()) throw new Failure(`${v} is in use: stop the compose deployment first (docker compose -p fleet-node down; docker compose -p fleet-master down)`);
      mounts.push('--mount', `type=volume,source=${v},target=/from/${name},readonly`);
    }
  }
  // Built aside and renamed: a copy cut short never looks like production's data.
  const script = `set -e
[ ! -e /to/prod ] || { echo "production has data already (/fleet-data/prod in the volume ${DATA_VOLUME}): nothing done" >&2; exit 1; }
rm -rf /to/prod.new; mkdir -p /to/prod.new; cd /to/prod.new
for d in hub node mongo postgres; do
  if [ -d /from/$d ]; then cp -a /from/$d $d; [ "$(cd /from/$d && find . | wc -l)" = "$(cd $d && find . | wc -l)" ]; echo "$d: $(du -sh $d | cut -f1) copied"
  else mkdir $d; case $d in hub|node) chown 1000:1000 $d;; *) chown 999:999 $d;; esac; echo "$d: empty"; fi
done
sync; mv /to/prod.new /to/prod`;
  run('docker', ['run', '--rm', '--mount', `type=volume,source=${DATA_VOLUME},target=/to`, ...mounts, 'pgvector/pgvector:pg17', 'bash', '-c', script], { show: true });
}

export async function deploy({ cwd, rehearse = true }) {
  if (git(['status', '--porcelain'], { cwd })) throw new Failure('production is deployed from a commit: commit first');
  const sha = git(['rev-parse', 'HEAD'], { cwd });
  git(['fetch', '-q', 'origin', 'main'], { cwd });
  try { git(['merge-base', '--is-ancestor', sha, 'origin/main'], { cwd }); } catch { throw new Failure(`${sha.slice(0, 12)} is not on origin/main: production runs only what is there`); }
  const tag = imageKey(sha, cwd);
  await ensureImages(sha, tag, cwd);
  if (rehearse) {
    console.log('rehearsal: the same image and chart in a throwaway environment');
    await up('rehearsal', { cwd, ttl: '30m', stores: true });
    down('rehearsal', cwd);
  }
  helm(['upgrade', '--install', 'fleet', CHART, '-n', PROD, '-f', path.join(CHART, 'values-prod.yaml'), '--set', `image.tag=${tag}`, '--atomic', '--timeout', '3m'], { show: true });
  inPod(PROD, ['status']);
}

export const release = (ref = 'origin/main') => inPod(PROD, ['release', ref]);
export const status = () => { kubectl(['-n', PROD, 'get', 'pods'], { show: true }); inPod(PROD, ['status']); };
