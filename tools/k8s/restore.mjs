// A backup put into a test environment: the proof that it restores. Never into production, whose data it would replace:
// that is done by hand, step by step (docs/standards/kubernetes.md, «Back up and restore»).
import fs from 'node:fs';
import path from 'node:path';
import { LIST } from './backup-in-pod.mjs';
import { prove, readList, storesFor } from './backup.mjs';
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

export async function restore(ns, { from, keyFile }, kube = kubectl) {
  if (!ns.startsWith(PREFIX)) throw new Failure(`${ns} is not a test environment, and a restore replaces a hub's data`);
  if (!from) throw new Failure('which backup? env restore [name] --from <its folder>');
  const dir = path.resolve(from), list = readList(dir), key = keyFile ? readKey(keyFile) : null;
  await prove(dir, list);
  const pods = () => kubeJson(['-n', ns, 'get', 'pod', '-l', 'app=hub'], kube).items;
  const pod = pods()[0].metadata.name;
  const inHub = (...args) => JSON.parse(inPod(ns, args, { script: 'backup-in-pod.mjs', show: false, kube }));
  const sh = (script, input) => kube(['-n', ns, 'exec', ...(input ? ['-i'] : []), pod, '--', 'sh', '-c', script], { input });
  const stores = storesFor(ns, dir, list, kube);
  let brings = false, replaces = false, release;
  try {
    sh(`rm -rf ${ARRIVES} && mkdir -m 700 ${ARRIVES}`);
    brings = true;
    for (const f of ['hub', LIST]) kube(['-n', ns, 'cp', f, `${pod}:${ARRIVES}/${f}`], { cwd: dir });
    if (key) sh(`umask 077; cat > ${ARRIVES}/hub/vault.key`, key);
    // All of it is checked before any of it is replaced: a hub's data and its datastores belong together.
    inHub('check', ARRIVES);
    stores.check();
    replaces = true;
    stores.putBack();
    ({ release } = inHub('swap', ARRIVES)); // and with it the folder is gone
  } catch (e) {
    let left = ''; // what arrived holds the backup's secrets, and the vault's key
    try { sh(`rm -rf ${ARRIVES}`); } catch { if (brings) left = `. ${ARRIVES} is still in the hub's pod, with what arrived of the backup: remove it`; }
    throw new Failure(`${replaces ? '' : 'nothing was replaced: '}${e.message}${left}`);
  }
  // The hub has the old files open until it ends. The container starts again in the same pod, whose data stays.
  const hub = () => pods()[0]?.status.containerStatuses?.[0];
  const before = hub().restartCount;
  sh('kill 1');
  for (const end = Date.now() + 300_000; !((now) => now?.ready && now.restartCount > before)(hub()); await new Promise((r) => setTimeout(r, 1000))) if (Date.now() > end) throw new Failure('the hub did not start on the restored data in 5 minutes: npm run k8s -- env logs');
  inPod(ns, ['providers', release], { kube });
  inPod(ns, ['status'], { kube });
  console.log(`restored    ${list.name}, taken from release ${list.release.slice(0, 12)}; this environment runs ${release.slice(0, 12)}`);
  if (stores.without.length) console.log(`not restored: ${stores.without.join(', ')}, which this environment does not have (env up --stores)`);
  for (const x of stores.notBack) console.log(`not put back: ${x}`);
  if (!key) console.log("the vault stays closed: the file of its key is in no backup. --vault-key <the file you keep it in> opens it");
}
