// The owner's live Fleet (namespace fleet-prod). Two ways to change it, both with a canary and a way back:
//   release  Fleet's code: the keeper's canary (ADR-006), no pod restarts, nothing disconnected.
//   deploy   the image or the chart: rehearsed first in a throwaway environment, then helm, rolled back if not ready.
// Before either, a backup of its data (backup.mjs), when the owner has set a folder for them.
import fs from 'node:fs';
import path from 'node:path';
import { NO_FOLDER, backup, backupFolder } from './backup.mjs';
import { CHART, Failure, ROOT, git, helm, kubectl, kubeJson } from './kube.mjs';
import { ensureImages, needProdData } from './cluster.mjs';
import { down, helmStatus, imageFlags, inPod, up } from './env.mjs';

export const PROD = 'fleet-prod';
const SECRET = 'fleet-secrets';

/** Whether the chart takes this setting from the secret. */
export const chartReads = (name) => ['hub', 'node', 'stores'].some((f) => new RegExp(`"${name}"|key: ${name}\\b`).test(fs.readFileSync(path.join(CHART, 'templates', `${f}.yaml`), 'utf8')));

const plain = (data, name) => Buffer.from(data[name] ?? '', 'base64').toString('utf8');

/** What is wrong with the settings (a Secret's data), by name: a value is never in what this returns. */
export function settingsWrong(data) {
  const wrong = [];
  for (const n of ['FLEET_NODE_TOKEN', 'FLEET_MONGO_PASSWORD', 'FLEET_PG_PASSWORD']) if (!plain(data, n)) wrong.push(`${n} is missing`);
  // Compose drops quotes around a value and a comment after it; kubectl keeps them, and the password is then another one.
  for (const n of Object.keys(data)) if (/^(["']).*\1$|\s#/.test(plain(data, n))) wrong.push(`${n} has quotes around it or a comment after it: write the bare value`);
  for (const n of ['FLEET_MONGO_USER', 'FLEET_PG_USER']) if (!['', 'fleet'].includes(plain(data, n))) wrong.push(`${n} is not fleet, the only database user the chart knows`);
  return wrong;
}

/** Compose's default for the hub's address, when the owner set none: right for a supervisor on the node in the cluster. */
export const publicUrlFlags = (data) => (plain(data, 'FLEET_HUB_PUBLIC_URL') ? [] : ['--set', 'hub.publicUrl=http://hub:7300']);

/** The tokens and passwords, from the owner's env file straight into the cluster: kubectl reads it, nothing prints it. */
export function secrets(file) {
  kubectl(['apply', '-f', '-'], { input: JSON.stringify({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: PROD } }) });
  const manifest = kubectl(['-n', PROD, 'create', 'secret', 'generic', SECRET, `--from-env-file=${path.resolve(file)}`, '--dry-run=client', '-o', 'json']);
  const { data } = JSON.parse(manifest);
  const wrong = settingsWrong(data ?? {});
  if (wrong.length) throw new Failure(`${file}: ${wrong.join('; ')}. Nothing was changed`);
  kubectl(['apply', '--server-side', '--force-conflicts', '-f', '-'], { input: manifest });
  const names = Object.keys(data);
  console.log(`secret ${SECRET}: ${names.length} settings`);
  const unread = names.filter((n) => !chartReads(n));
  if (unread.length) console.log(`ignored, the chart does not read them (values-prod.yaml and \`cluster up --work\` hold their like): ${unread.join(', ')}`);
}

/** The command that ends a deploy cut short: back to the revision that ran, never just "the one before" (it may be the failed one). */
export function wayOn(history) {
  // `deployed` is helm's word for the one that runs; a rollback that failed can leave a bad one `superseded`.
  const good = history.findLast((h) => h.status === 'deployed') ?? history.findLast((h) => h.status === 'superseded');
  return good ? `rollback fleet ${good.revision}` : 'uninstall fleet';
}

/**
 * A backup of production before it changes. No folder set: said, and nothing is copied. One that fails stops the change,
 * unless the caller said to go on.
 */
export async function backupFirst({ goOn = false, env = process.env, take = (folder) => backup(PROD, folder), say = console.log } = {}) {
  if (!env.FLEET_BACKUP_DIR) return void say(`no backup was taken first: ${NO_FOLDER}`);
  try { await take(backupFolder(null, env)); } catch (e) {
    if (!goOn) throw new Failure(`the backup failed, so production was not changed: ${e.message}. To go on without one: --even-without-backup`);
    say(`the backup failed, and you said to go on without one: ${e.message}`);
  }
}

export async function deploy({ cwd, goOn }) {
  if (git(['status', '--porcelain'], { cwd })) throw new Failure('production is deployed from a commit: commit first');
  const sha = git(['rev-parse', 'HEAD'], { cwd });
  if (git(['rev-parse', '--show-toplevel'], { cwd }) !== git(['rev-parse', '--show-toplevel'], { cwd: ROOT })) throw new Failure("run this command from the checkout it belongs to: the chart is that checkout's");
  git(['fetch', '-q', 'origin', 'main'], { cwd });
  try { git(['merge-base', '--is-ancestor', sha, 'origin/main'], { cwd }); } catch { throw new Failure(`${sha.slice(0, 12)} is not on origin/main: production runs only what is there`); }
  needProdData();
  const was = helmStatus(PROD);
  if (was?.startsWith('pending')) throw new Failure(`an earlier deploy was cut short (${was}), or is running now. Once none is (it asks for your yes first, «prod allow»): npm run k8s -- helm ${wayOn(JSON.parse(helm(['history', 'fleet', '-n', PROD, '-o', 'json'])))} -n ${PROD} --wait (the data stays), then deploy again`);
  // By commit, and deployed by digest: an environment's image holds the checkout of whoever built it first.
  const image = await ensureImages(sha, `main-${sha}`, cwd);
  console.log('rehearsal: the same image and chart in a throwaway environment');
  await up('rehearsal', { cwd, ttl: '30m', stores: true, image });
  down('rehearsal', cwd);
  needProdData(); // again: the build and the rehearsal took minutes
  if (was) await backupFirst({ goOn });
  else console.log('no backup was taken first: production does not run yet');
  helm(['upgrade', '--install', 'fleet', CHART, '-n', PROD, '-f', path.join(CHART, 'values-prod.yaml'), ...imageFlags(image), ...publicUrlFlags(kubeJson(['-n', PROD, 'get', 'secret', SECRET]).data), '--atomic', '--timeout', '3m'], { show: true });
  inPod(PROD, ['status']);
}

export async function release(ref = 'origin/main', { goOn, first = backupFirst, start = (r) => inPod(PROD, ['release', r]) } = {}) {
  await first({ goOn });
  start(ref);
}
export const status = () => { kubectl(['-n', PROD, 'get', 'pods'], { show: true }); inPod(PROD, ['status']); };
