// A backup put into a test environment: the proof that it restores. Never into production, whose data it would replace:
// that is done by hand, step by step (docs/standards/kubernetes.md, «Back up and restore»).
import fs from 'node:fs';
import path from 'node:path';
import { LIST } from './backup-in-pod.mjs';
import { prove, readList, restoreStores } from './backup.mjs';
import { PREFIX, inPod } from './env.mjs';
import { Failure, kubeJson, kubectl } from './kube.mjs';

const ARRIVES = '/data/restored';

/** The vault's key from the file it was kept in: its 32 bytes, or those in base64, as a password manager keeps them. */
export function readKey(file) {
  const kept = fs.readFileSync(file);
  const key = kept.length === 32 ? kept : Buffer.from(kept.toString('latin1').trim(), 'base64');
  if (key.length !== 32) throw new Failure(`${file} is not a vault's key (32 bytes, or their base64)`);
  return key;
}

export async function restore(ns, { from, keyFile }) {
  if (!ns.startsWith(PREFIX)) throw new Failure(`${ns} is not a test environment, and a restore replaces a hub's data`);
  if (!from) throw new Failure('which backup? env restore [name] --from <its folder>');
  const dir = path.resolve(from), list = readList(dir), key = keyFile ? readKey(keyFile) : null;
  await prove(dir, list);
  const pods = () => kubeJson(['-n', ns, 'get', 'pod', '-l', 'app=hub']).items;
  const pod = pods()[0].metadata.name;
  const sh = (script, input) => kubectl(['-n', ns, 'exec', ...(input ? ['-i'] : []), pod, '--', 'sh', '-c', script], { input });
  sh(`rm -rf ${ARRIVES} && mkdir -m 700 ${ARRIVES}`);
  for (const f of ['hub', LIST]) kubectl(['-n', ns, 'cp', f, `${pod}:${ARRIVES}/${f}`], { cwd: dir });
  if (key) sh(`umask 077; cat > ${ARRIVES}/hub/vault.key`, key);
  const without = restoreStores(ns, dir, list);
  const { release } = JSON.parse(inPod(ns, ['swap', ARRIVES], { script: 'backup-in-pod.mjs', show: false }));
  // The hub has the old files open until it ends. The container starts again in the same pod, whose data stays.
  const hub = () => pods()[0]?.status.containerStatuses?.[0];
  const before = hub().restartCount;
  sh('kill 1');
  for (const end = Date.now() + 300_000; !((now) => now?.ready && now.restartCount > before)(hub()); await new Promise((r) => setTimeout(r, 1000))) if (Date.now() > end) throw new Failure('the hub did not start on the restored data in 5 minutes: npm run k8s -- env logs');
  inPod(ns, ['providers', release]);
  inPod(ns, ['status']);
  console.log(`restored    ${list.name}, taken from release ${list.release.slice(0, 12)}; this environment runs ${release.slice(0, 12)}`);
  if (without.length) console.log(`not restored: ${without.join(', ')}, which this environment does not have (env up --stores)`);
  if (!key) console.log("the vault stays closed: its key is not in a backup. --vault-key <the file you keep it in> opens it");
}
