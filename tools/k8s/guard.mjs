// The lock on production for what is typed by hand: `npm run k8s -- kubectl …` and `… helm …` (docs/standards/kubernetes.md,
// «By hand»). Reading goes through. What changes production, or could, waits until a person allowed it, at a terminal, for
// one shell and a short time. It stops accidents, an agent's or a script's; whoever starts kubectl itself never meets it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { PREFIX } from './env.mjs';
import { Failure, KUBECONFIG, helm, kubectl, ownArgs, refuseOtherCluster } from './kube.mjs';
import { PROD } from './prod.mjs';

/** The variable that carries a person's yes, in the shell they gave it in. */
export const YES = 'FLEET_PROD_ALLOWED';
/** How long a yes holds after the last command it let through: counted anew by each, so no recipe is cut off half way. */
export const HOLDS_MS = 15 * 60_000;
export const HOW = `${YES}=$(npm run -s k8s -- prod allow) && export ${YES}`;
const NOTES = path.join(path.dirname(KUBECONFIG), 'fleet-prod-allowed');
/** Its namespace, the chart's settings for it, and where the cluster has its data. */
const PRODUCTION = new RegExp(`${PROD}|values-prod|fleet-data`, 'i');

const set = (words) => new Set(words.split(/\s+/));
/** They ask no cluster for anything of a namespace's. */
const NOWHERE = { kubectl: set('version explain api-resources api-versions help'), helm: set('version template lint show help') };
const READS = { kubectl: set('get describe logs top events rollout-status rollout-history'), helm: set('list ls status get history hist') };
/** What may change a test environment unasked. A verb in none of these lists counts as a change to production. */
const CHANGES = {
  kubectl: set('exec attach cp port-forward run debug delete create patch edit annotate label scale autoscale expose set rollout wait'),
  helm: set('install upgrade uninstall delete del un rollback test'),
};
const COMMANDED = set('exec run debug create');
/** The verbs whose first word is a kind of object (`set` and `rollout`: the second), and the kinds that lie in a namespace. */
const OF_A_KIND = set('delete create patch edit annotate label scale autoscale expose set rollout wait');
const KINDS = set(`all pod pods po deployment deployments deploy statefulset statefulsets sts daemonset daemonsets ds replicaset replicasets rs
  job jobs cronjob cronjobs cj service services svc endpoints ep endpointslice endpointslices ingress ingresses ing networkpolicy networkpolicies netpol
  configmap configmaps cm secret secrets persistentvolumeclaim persistentvolumeclaims pvc serviceaccount serviceaccounts sa token role roles
  rolebinding rolebindings resourcequota resourcequotas quota limitrange limitranges limits poddisruptionbudget poddisruptionbudgets pdb
  horizontalpodautoscaler horizontalpodautoscalers hpa event events ev`);
/** Flags whose value is the next word, and flags without one. After any other, a word may be its value. */
const TAKES = set(`-n --namespace -l --selector -o --output -c --container -L -v -k --kustomize --filename --patch --type --image --name --for --timeout --tail --since
  --replicas --port --target-port --grace-period --restart --env --labels --overrides --field-selector --from --from-literal --from-file --address --retries --version --set --values`);
const ALONE = set('-A --all-namespaces -i --stdin -t --tty -q --quiet -w --watch -R --recursive -h --help --all --force --now --overwrite --previous --follow --timestamps --wait --atomic --install --debug');
const FILES = ['-f', '--filename', '-k', '--kustomize'];

/** A command line as kubectl and helm read it: its words, the namespaces it names, its flags; `sure`: how many words stand before a flag this does not know. */
function read(tool, args) {
  const words = [], spaces = [], flags = [];
  let sure = Infinity;
  for (let i = 0; i < args.length; i++) {
    let name, value;
    if (!/^-./.test(args[i])) { words.push(args[i]); continue; }
    if (args[i].startsWith('--')) [, name, value] = /^([^=]+)(?:=(.*))?$/s.exec(args[i]) ?? [null, args[i]];
    else {
      // Letters may be written together: the first that takes a value has the rest.
      const letters = [...args[i].slice(1)], at = letters.findIndex((c) => !ALONE.has(`-${c}`));
      flags.push(...letters.slice(0, at === -1 ? undefined : at).map((c) => `-${c}`));
      if (at === -1) continue;
      name = `-${letters[at]}`;
      value = letters.slice(at + 1).join('').replace(/^=/, '') || undefined;
      // One this does not know, with letters after it: -n may be among them.
      if (value !== undefined && !TAKES.has(name) && !'fp'.includes(letters[at])) spaces.push(args[i]);
    }
    flags.push(name);
    const takes = TAKES.has(name) || name === '-f' || (name === '-p' && tool === 'kubectl');
    if (value === undefined && takes) value = args[++i] ?? '';
    else if (value === undefined && !ALONE.has(name)) sure = Math.min(sure, words.length);
    if (name === '-n' || name === '--namespace') spaces.push(value);
  }
  return { words, spaces, flags, sure };
}

/** Whether what a change names lies in the namespace it is given, and not in the whole cluster (`ns`, `node`) or another one. */
function staysInside([verb, ...words]) {
  if (verb === 'cp') return words.every((w) => /^([^/:]+)\/[^/:]+:/.exec(w)?.[1].startsWith(PREFIX) ?? true);
  const first = OF_A_KIND.has(verb) ? [words[['set', 'rollout'].includes(verb) ? 1 : 0] ?? ''] : [];
  // kind/name; not key=a/value, nor a/key- (a label taken off).
  const named = words.filter((w) => /^[^=]*\/[^=]*[^=-]$/.test(w));
  return [...first, ...named].flatMap((w) => w.split(',')).every((w) => KINDS.has(w.split(/[/.]/)[0].toLowerCase()));
}

/** Why a person must allow this command first; null when it only reads, or certainly stays in a test environment. */
export function whyAsk(tool, args) {
  const own = ownArgs(args), { words, spaces, flags, sure } = read(tool, own);
  if (!words.length || own.includes('--help') || own.includes('-h')) return null;
  // After `--` only these have a pod's command; to any other verb those are more names.
  const asked = COMMANDED.has(words[0]) ? own : args;
  words.push(...asked.slice(own.length + 1));
  const verb = words[0], known = sure >= (verb === 'rollout' ? 2 : 1);
  if (known && NOWHERE[tool].has(verb)) return null;
  const secret = tool === 'kubectl' && asked.some((a) => a.split(',').some((x) => /^secrets?([./]|$)/i.test(x)));
  // To `logs`, -f is another flag.
  const file = tool === 'kubectl' && verb !== 'logs' && FILES.some((f) => flags.includes(f));
  const everywhere = flags.includes('-A') || flags.includes('--all-namespaces');
  const reads = known && !file && !flags.includes('--raw') && READS[tool].has(verb === 'rollout' ? `rollout-${words[1]}` : verb);
  if (reads && !secret) return null;
  const does = reads ? 'it reads out a Secret' : 'it does more than read', another = spaces.find((s) => !s.startsWith(PREFIX));
  if (args.some((a) => PRODUCTION.test(a))) return `${does}, and names production`;
  if (!spaces.length) return `${does}, and names no namespace`;
  if (everywhere) return `${does}, in every namespace`;
  if (another !== undefined) return `${does}, and ${another || 'an empty name'} is not a test environment`;
  if (reads) return null;
  if (file) return 'a file can name anything in the cluster';
  if (!known || !CHANGES[tool].has(verb)) return `what \`${verb}\` does is not known here, so it counts as a change to production`;
  return tool === 'helm' || staysInside(words) ? null : 'it names what does not lie in a test environment, or a kind of object that is not known here';
}

const noteOf = (dir, yes) => path.join(dir, crypto.createHash('sha256').update(yes).digest('hex'));
/** A note holds the time its yes was last used, and has the yes only as its hash. */
function holds(note) {
  try { return Math.abs(Date.now() - Number(fs.readFileSync(note, 'utf8'))) < HOLDS_MS; } catch { return false; }
}
function write(note) {
  fs.mkdirSync(path.dirname(note), { recursive: true, mode: 0o700 });
  fs.writeFileSync(note, String(Date.now()), { mode: 0o600 });
}

/** kubectl or helm as typed after `npm run k8s --`: only on Fleet's cluster, and not on production unless it reads or a person allowed it. */
export function passThrough(tool, args, { env = process.env, dir = NOTES, call = tool === 'kubectl' ? kubectl : helm } = {}) {
  refuseOtherCluster([tool, ...args]);
  const go = () => call(args, { show: true, stdin: true });
  const why = whyAsk(tool, args);
  if (!why) return go();
  // The last word: without `npm run -s`, npm's own lines came before it.
  const yes = (env[YES] ?? '').trim().split(/\s+/).at(-1), note = noteOf(dir, yes);
  if (!yes || !holds(note)) {
    throw new Failure(`not run: ${why}, and ${yes ? 'the yes this shell had is over' : 'nobody allowed that in this shell'}. A person allows it, at a terminal:
  ${HOW}
then the same command in that shell (docs/standards/kubernetes.md, «By hand»). An agent asks the owner to. What stays in a test environment needs no yes: name it (-n ${PREFIX}<name>), and give no file (-f) and nothing of the whole cluster`);
  }
  write(note);
  try { return go(); } finally { write(note); }
}

/** Asks one line of a terminal; '' when it is closed instead. */
function ask(input, output, question) {
  const line = readline.createInterface({ input, output });
  return new Promise((resolve) => { line.on('close', () => resolve('')); line.question(question, (said) => { resolve(said); line.close(); }); });
}

/** `prod allow`: a person types production's name, and the shell that keeps what this prints may change it for a while. */
export async function allow({ input = process.stdin, terminal = process.stderr, answer = process.stdout, dir = NOTES } = {}) {
  if (!input.isTTY || !terminal.isTTY) throw new Failure(`only a person allows a change to production by hand, and there is no terminal here to ask one. An agent asks the owner, who does it in a terminal of their own (in Git Bash's own window it may not count as one: use Windows Terminal):\n  ${HOW}`);
  if (answer.isTTY) throw new Failure(`nothing was allowed: this shell has to keep the answer. Run it so:\n  ${HOW}`);
  terminal.write(`What you type in this shell, and what you start from it, may then change production, until ${HOLDS_MS / 60_000} minutes after the last command that did.\n`);
  if ((await ask(input, terminal, `Type ${PROD} to allow it: `)).trim() !== PROD) throw new Failure('that is not its name: nothing was allowed');
  const yes = crypto.randomBytes(16).toString('hex');
  write(noteOf(dir, yes));
  for (const f of fs.readdirSync(dir)) if (/^[0-9a-f]{64}$/.test(f) && !holds(path.join(dir, f))) fs.rmSync(path.join(dir, f), { force: true });
  answer.write(`${yes}\n`);
}
