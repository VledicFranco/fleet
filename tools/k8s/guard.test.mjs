// What `npm run k8s -- kubectl …` and `… helm …` let through to production unasked, and what a person's yes opens, for whom
// and for how long. No kubectl runs here: the call is the test's own, and production is only a word in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { HOLDS_MS, HOW, YES, allow, passThrough, whyAsk } from './guard.mjs';
import { ROOT } from './kube.mjs';
import { FLAGS } from './line.mjs';

const asks = (line, why = /./) => { const [tool, ...args] = Array.isArray(line) ? line : line.split(' '); assert.match(whyAsk(tool, args) ?? 'NOT ASKED', why, `${line}`); assert.notEqual(whyAsk(tool, args), null, `${line}`); };
const free = (line) => { const [tool, ...args] = Array.isArray(line) ? line : line.split(' '); assert.equal(whyAsk(tool, args), null, `${line}`); };

test('reading production is never asked about, wherever the namespace stands', () => {
  for (const line of [
    'kubectl -n fleet-prod get pods', 'kubectl get pods -n fleet-prod -o yaml', 'kubectl get deploy,svc --namespace=fleet-prod', 'kubectl -nfleet-prod get pods -w', 'kubectl get ns fleet-prod', 'kubectl get pods -A',
    'kubectl get nodes', 'kubectl -n fleet-prod describe pod hub-0', 'kubectl -n fleet-prod logs deploy/hub --since=1h --previous', 'kubectl logs -f -n fleet-prod deploy/hub', 'kubectl logs -fp --tail 20 -n fleet-prod deploy/hub',
    'kubectl -n fleet-prod top pod', 'kubectl -n fleet-prod events', 'kubectl -n fleet-prod rollout status deploy/hub', 'kubectl rollout history deploy/hub -n fleet-prod',
    'helm list -A', 'helm ls -n fleet-prod', 'helm status fleet -n fleet-prod', 'helm get values fleet -n fleet-prod', 'helm history fleet -n fleet-prod -o json', 'helm --debug list -n fleet-prod',
    'kubectl --request-timeout 5s get pods -n fleet-prod', 'kubectl --as somebody -v 6 get pods -n fleet-prod --show-labels', 'helm --burst-limit 10 list -n fleet-prod', 'helm repo list', 'helm dependency build deploy/helm/fleet', 'helm repo', 'kubectl rollout --help',
    'kubectl version', 'kubectl options', 'kubectl completion bash', 'helm env', 'helm completion bash', 'kubectl explain pod.spec', 'helm template fleet deploy/helm/fleet -f deploy/helm/fleet/values-prod.yaml', 'kubectl', 'kubectl delete --help', 'helm uninstall -h', 'kubectl -h delete', 'kubectl -n fleet-prod delete pod hub-0 --force --help', 'kubectl exec hub-0 -n fleet-prod -ih -- ls',
  ]) free(line);
});

test('everything else that names production is asked about, also a verb it does not know', () => {
  for (const line of [
    'kubectl -n fleet-prod exec deploy/hub -- ls', 'kubectl -n fleet-prod exec -it deploy/hub -- bash', 'kubectl exec deploy/hub -itn fleet-prod -- bash', 'kubectl -n fleet-prod cp x hub-0:/x', 'kubectl cp fleet-prod/hub-0:/data x',
    'kubectl -n fleet-prod port-forward deploy/hub 1:7300', 'kubectl -n fleet-prod delete pod hub-0', 'kubectl delete ns fleet-prod', 'kubectl delete namespace/fleet-prod', 'kubectl -n fleet-prod rollout restart deploy/hub', 'kubectl -n fleet-prod rollout undo deploy/hub',
    'kubectl -n fleet-prod scale deploy/hub --replicas=0', 'kubectl -n fleet-prod annotate deploy/hub a=b', 'kubectl -n fleet-prod wait pod --all --for=delete', 'kubectl -n fleet-prod conjure pods', 'kubectl conjure get -n fleet-prod', 'kubectl --as version delete pod x -n fleet-prod',
    'helm rollback fleet -n fleet-prod', 'helm uninstall fleet -n fleet-prod --wait', 'helm upgrade fleet x --namespace fleet-prod', 'helm conjure fleet -n fleet-prod',
    // From a test environment: another -n after the first, a word for its pod, the chart's settings for production, its disk.
    'kubectl -n fleet-env-a -n fleet-prod delete pod x', 'kubectl -n fleet-env-a exec deploy/hub -- curl http://hub.fleet-prod:7300', 'helm upgrade fleet deploy/helm/fleet -n fleet-env-a -f deploy/helm/fleet/values-prod.yaml', 'helm install x y -n fleet-env-a --set dataPath=/fleet-data/prod',
  ]) asks(line, /names production$/);
});

test('a -h that is the pod\'s own, a flag\'s value or taken back does not pass for a question about the command', () => {
  for (const line of [
    'run pg --image=postgres --restart=Never --command -- psql -h postgres -U fleet', 'run pg --image=postgres --attach --privileged -- psql -h postgres', 'exec -i hub-0 -q -- psql -h postgres', 'exec hub-0 -iq -- claude --help', 'debug hub-0 --image=x --share-processes -- ls -h',
    'rollout restart deploy/hub --field-manager --help', 'delete pod hub-0 --cache-dir -h --wait=false', 'delete pod hub-0 --help --help=false', 'delete pod hub-0 -h -h=false',
    // One it does not know may have the -h, or the flag before it, as its value; and a group before the verb moves every value by one word.
    'delete pod hub-0 --conjured --help', 'delete pod hub-0 --conjured -n -l --help', '-Rn delete --help -f x.yaml', 'rollout -Rn restart --help -f x.yaml',
  ]) for (const args of [`kubectl -n fleet-prod ${line}`, `kubectl ${line} -n=fleet-prod`].slice(0, line.includes(' -- ') ? 1 : 2)) asks(args, /names production$/);
  asks('helm uninstall fleet -n fleet-prod --description --help', /names production$/);
});

test('which word is the verb is only believed where the tool itself would look for it', () => {
  // Before its verb the tool knows the root's flags alone: any other takes the next word, and a group of letters takes none.
  for (const line of ['-Rn delete get pods --all -n fleet-prod --wait=false', '--all events delete -n fleet-prod --wait=false', '--now events delete --all -n fleet-prod', '-i get run --image=busybox -n fleet-prod', '-i version delete pod hub-0 -n fleet-prod', '--overwrite events annotate --all x=y -n fleet-prod', '--show-labels get pods -n fleet-prod', 'rollout --watch status restart deploy/hub -n fleet-prod'])
    asks(`kubectl ${line}`, /^it may do more than read \(`-.*` stands before its verb\), and it names production$/);
  asks('helm --wait list uninstall fleet -n fleet-prod --ignore-not-found', /^it may do more than read \(`--wait` stands before its verb\), and it names production$/);
  asks('kubectl -A events delete --all --wait=false', /names no namespace$/);
  asks('kubectl -Rn delete -A -f x.yaml', /in every namespace$/); // no word is left for a verb
  for (const line of ['-i get run x --image=y', '-Rn fleet-env-a delete pod x', 'create --tty secret ns x']) asks(`kubectl -n fleet-env-a ${line}`, /^what it does is not known here, with `-.*` before its verb$/);
  asks(['kubectl', '', 'delete', 'pod', 'hub-0', '-n', 'fleet-prod'], /names production$/);
  asks(['kubectl', '-', 'delete', 'pod', 'hub-0', '-n', 'fleet-prod'], /names production$/);
  // A value a flag has from the next word hides nothing: the verb after it is seen.
  asks('kubectl --cache-dir get delete pod x -n fleet-prod', /^it does more than read, and it names production$/);
  asks('kubectl -n fleet-env-a delete --cache-dir pods ns --all', /does not lie in a test environment/);
  asks('kubectl -n fleet-env-a delete pod x --all_namespaces=true', /in every namespace$/);
});

test('the lists of flags say of helm\'s what helm says itself', { skip: spawnSync('helm', ['version'], { stdio: 'ignore' }).status !== 0 && !process.env.CI && 'helm is not installed' }, () => {
  const { takes, alone, root } = FLAGS.helm;
  let seen = 0;
  for (const verb of [[], ['install'], ['upgrade'], ['uninstall'], ['rollback'], ['test']]) {
    const said = spawnSync('helm', [...verb, '--help'], { encoding: 'utf8' }).stdout;
    // `--timeout duration   …` has a value, `--wait   …` none, and `--dry-run string[="client"]` none from the next word.
    for (const [, short, long, type] of said.matchAll(/^ +(?:(-\w), )?(--[\w-]+)(?: (\S+))? {2,}/gm)) for (const f of [short, long].filter(Boolean)) {
      if (!takes.has(f) && !alone.has(f)) continue; // not known, so asked about
      seen++;
      assert.equal(takes.has(f), type !== undefined && !type.includes('[='), `helm ${verb} ${f}`);
      if (root.has(f)) assert.ok(verb.length || said.includes(long));
    }
  }
  assert.ok(seen > 60, `${seen}`);
  for (const { takes: t, alone: a, root: r } of Object.values(FLAGS)) { assert.deepEqual([...t].filter((f) => a.has(f)), []); assert.ok([...r].every((f) => a.has(f))); }
});

test('what could reach production without naming it is asked about', () => {
  for (const line of ['kubectl delete pod x', 'kubectl exec deploy/hub -- ls', 'kubectl drain k3d-fleet-server-0', 'kubectl proxy', 'kubectl apply -f x.yaml', 'helm uninstall fleet', 'kubectl get --raw /api/v1/nodes', 'kubectl run pg --image=postgres --command -- tool -n fleet-env-a']) asks(line, /names no namespace$/);
  for (const line of ['kubectl delete pod --all -A', 'kubectl -n fleet-env-a delete pod --all --all-namespaces', 'kubectl -n fleet-env-a delete pod x -wA']) asks(line, /namespace/);
  for (const line of ['kubectl -n kube-system delete pod x', 'kubectl -n default run x --image=y', 'kubectl -n fleet-env-a -nkube-system delete pod x', 'kubectl -n= delete pod x', 'helm uninstall x -n fleet-env-a -gn kube-system', ['kubectl', 'delete', 'pod', 'x', '-n']]) asks(line, /not a test environment$/);
  // What belongs to the whole cluster, though a test environment is named.
  for (const line of ['delete ns --all', 'delete namespace -l x=y', 'delete pod/x ns/y', 'delete pods,ns --all', 'delete pv --all', 'delete --all', 'create ns x', 'create clusterrole x --verb=get --resource=pods', 'patch node x -p {"a/b":1}', 'label Namespace x a=b', 'debug node/k3d-fleet-server-0 --image=y', 'cp x default/pod:/y', 'rollout restart ns/x', 'delete crds.v1.apiextensions.k8s.io x', 'delete pod/x -- ns/y']) asks(`kubectl -n fleet-env-a ${line}`, /does not lie in a test environment/);
  for (const line of ['apply -f x.yaml', 'delete -f x.yaml', 'create -f -', 'apply -k x', 'apply --filename=x.yaml', 'get -f x.yaml']) asks(`kubectl -n fleet-env-a ${line}`, /a file can name anything/);
  // A chart can name a namespace of its own, and so can settings under another name than production's.
  for (const line of ['install x ./my-chart', 'install -g my-chart', 'upgrade x my-chart --install', 'install x deploy/helm/fleet -f my-values.yaml', 'install x deploy/helm/fleet --values=deploy/helm/fleet/values-env.yaml,my-values.yaml', 'install x deploy/helm/fleet --post-renderer x', 'install x -- my-chart']) asks(`helm -n fleet-env-a ${line}`, /a chart, or a file of settings, can name anything/);
  for (const [line, verb] of [['kubectl -n fleet-env-a conjure pods', 'conjure'], ['kubectl -n fleet-env-a drain x', 'drain'], ['kubectl -n fleet-env-a proxy', 'proxy'], ['kubectl -n fleet-env-a --as exec drain x', 'drain'], ['helm conjure x -n fleet-env-a', 'conjure']])
    asks(line, new RegExp(`^no list here has \`${verb}\`, so it counts as a change to production$`));
  // A flag it does not know may have the next word as its value: which word is the verb is then a guess.
  for (const line of ['kubectl -n fleet-env-a --conjured get delete pod x', 'kubectl -n fleet-env-a delete --conjured pods ns x', 'kubectl -n fleet-env-a rollout --revision status restart deploy/x']) asks(line, /is not known here/);
});

test('the reason is a true one: a command that may well only read is not said to do more', () => {
  for (const line of ['kubectl auth can-i --list', 'kubectl cluster-info', 'helm plugin list', 'kubectl cordon k3d-fleet-server-0', 'kubectl taint nodes x a=b:NoSchedule', 'kubectl certificate approve x']) asks(line, /^no list here has this verb, so it counts as a change, and it names no namespace$/);
  asks('kubectl -n fleet-prod conjure pods', /^no list here has this verb, so it counts as a change, and it names production$/);
  // What a file can do is known, whatever the verb.
  for (const line of ['apply -f x.yaml', 'replace -f x.yaml', 'apply -k x', 'diff -f x.yaml', 'get -f x.yaml']) {
    asks(`kubectl ${line}`, /^a file can name anything in the cluster, and it names no namespace$/);
    asks(`kubectl -n fleet-prod ${line}`, /^a file can name anything in the cluster, and it names production$/);
  }
  asks('kubectl -n fleet-prod delete -f x.yaml', /^it does more than read, and it names production$/);
  asks('kubectl get --raw /version', /^--raw can ask for anything, and it names no namespace$/);
  for (const line of ['get --raw /version', 'get --raw=/api/v1/secrets', 'delete pod x --raw=/api/v1/nodes/x']) asks(`kubectl -n fleet-env-a ${line}`, /^--raw can ask for anything$/);
});

test('no Secret of production is read out unasked, however it is named', () => {
  for (const line of ['get secret fleet-secrets -o yaml', 'get secrets', 'get Secret/fleet-secrets', 'get pods,secrets -o json', 'get secrets.v1. x', 'describe secret fleet-secrets', 'get -- secret x']) asks(`kubectl -n fleet-prod ${line}`, /reads out a Secret, and it names production/);
  asks('kubectl get secrets -A -o yaml', /reads out a Secret, and it names no namespace/);
  asks('kubectl get secret x -n kube-system', /kube-system is not a test environment/);
  free('kubectl -n fleet-env-a get secret fleet-dev-secrets -o yaml');
});

test('a test environment is changed unasked, as before', () => {
  for (const line of ['exec -it deploy/hub -- bash', 'exec deploy/hub -it -- ls /data/hub', 'exec deploy/hub --container=hub -- curl -s http://hub:7300/api', 'debug hub-0 --image=x -- cat /a/b', 'exec -i deploy/hub -- sh -c "rm -rf /tmp/x"', 'exec hub-0 -q -- ls /data', 'run x --image=busybox --command -- /bin/sh -c ls', 'run x --image=y --attach -- /bin/ls -n kube-system', 'delete pod x --as somebody', '--as get delete pod x', 'cp x hub-0:/data/x', 'cp fleet-env-a/hub-0:/data/x C:/y/x', 'port-forward svc/hub 8080:7300', 'delete pod hub-0', 'delete pod/x svc/y', 'delete all --all', 'delete pod x --grace-period 0 --force', 'rollout restart deploy/hub', 'rollout undo deploy/hub',
    'scale --replicas=0 deploy/node', 'set image deploy/hub hub=a/b:c', 'set env deployment.apps/hub A=b', 'create secret generic x --from-literal=a=b', 'run x --image a/b --rm -it -- sh', 'annotate pod x fleet.local/a=b c/d-', 'patch deploy hub --type merge -p {"a/b":1}', 'wait --for condition=ready pod -l app=hub', 'debug hub-0 --image=x'])
    free(`kubectl -n fleet-env-a ${line}`);
  for (const line of ['helm upgrade --install fleet deploy/helm/fleet -n fleet-env-a -f deploy/helm/fleet/values-env.yaml --wait', 'helm uninstall fleet --namespace fleet-env-a', 'helm rollback fleet 2 -n=fleet-env-a']) free(line);
});

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-guard-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'notes');
}
/** A terminal somebody types `types` at, and what was said there and answered to the shell. */
function terminal(types, { input = {}, answer = {} } = {}) {
  const heard = { said: '', answered: '' }, stream = (key) => Object.assign(new PassThrough().on('data', (d) => { heard[key] += d; }), { isTTY: key === 'said' });
  const o = { input: Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} }, input), terminal: stream('said'), answer: Object.assign(stream('answered'), answer) };
  if (types === null) o.input.end(); else o.input.write(`${types}\r`);
  return { heard, o };
}
const CHANGE = ['-n', 'fleet-prod', 'rollout', 'restart', 'deploy/hub'];
/** Tries that command in a shell with `yes`: whether it ran. */
function tries(dir, yes, call = () => {}) {
  let ran = false;
  const env = yes === undefined ? {} : { [YES]: yes };
  try { passThrough('kubectl', CHANGE, { dir, env, call: (args, o) => { ran = true; assert.deepEqual([args, o], [CHANGE, { show: true, stdin: true }]); call(); } }); } catch (e) { return ran ? e : e.message; }
  return ran;
}

test('without a yes a change is not run, and the refusal says how a person gives one', (t) => {
  const dir = folder(t);
  for (const [yes, why] of [[undefined, 'nobody allowed that in this shell'], ['', 'nobody allowed that in this shell'], ['0'.repeat(32), 'the yes this shell had is over'], ['../x', 'the yes this shell had is over']]) {
    const said = tries(dir, yes);
    assert.ok(said.startsWith(`not run: it does more than read, and it names production, and ${why}.`), said);
    assert.ok(said.includes(HOW) && /kubernetes\.md, «By hand»/.test(said) && /An agent asks the owner/.test(said));
  }
  assert.ok(!fs.existsSync(dir), 'asking leaves nothing');
  const ran = [];
  passThrough('kubectl', ['-n', 'fleet-prod', 'get', 'pods'], { dir, env: {}, call: (args) => ran.push(args[2]) });
  assert.deepEqual(ran, ['get']);
  assert.throws(() => passThrough('kubectl', ['get', 'pods', '--context=x'], { dir, env: {}, call: () => assert.fail('it ran') }), /only ever reach/);
});

test('a person\'s yes opens production to the shell that has it, until a while after its last command', async (t) => {
  const dir = folder(t), { heard, o } = terminal('fleet-prod');
  await allow({ ...o, dir });
  assert.match(heard.answered, /^[0-9a-f]{32}\n$/, 'only the yes goes to the shell');
  assert.match(heard.said, /until 15 minutes after the last command[^]*Type fleet-prod to allow it/);
  const yes = heard.answered.trim(), [note] = fs.readdirSync(dir), file = path.join(dir, note);
  assert.ok(!note.includes(yes) && !fs.readFileSync(file, 'utf8').includes(yes), 'the yes itself is on no disk');
  assert.equal(tries(dir, yes), true);
  assert.equal(tries(dir, `> fleet@ k8s\n> node tools/k8s/cli.mjs prod allow\n\n${yes}`), true, 'npm run without -s');
  assert.match(tries(dir, undefined), /nobody allowed/, 'another shell');
  assert.match(tries(dir, note), /is over/, 'what is on the disk opens nothing');
  const last = (msAgo) => fs.writeFileSync(file, String(Date.now() - msAgo)), left = () => Date.now() - Number(fs.readFileSync(file, 'utf8'));
  last(HOLDS_MS - 60_000);
  assert.equal(tries(dir, yes), true);
  assert.ok(left() < 60_000, 'each command counts the time anew');
  // One that takes longer than the time: the next step of the recipe still runs, also after one that failed or was stopped.
  last(HOLDS_MS - 60_000);
  assert.equal(tries(dir, yes, () => { assert.ok(left() < 60_000); last(HOLDS_MS * 2); }), true);
  assert.ok(left() < 60_000);
  assert.match(tries(dir, yes, () => { last(HOLDS_MS * 2); throw new Error('the pod is gone'); }).message, /the pod is gone/);
  assert.ok(left() < 60_000);
  for (const ms of [HOLDS_MS + 1000, -HOLDS_MS - 1000]) { last(ms); assert.match(tries(dir, yes), /the yes this shell had is over/); }
  // The next yes sweeps the ones that are over, and no other file.
  fs.writeFileSync(path.join(dir, 'mine.txt'), '');
  const [one, two] = [terminal('fleet-prod'), terminal(' fleet-prod ')];
  await allow({ ...one.o, dir }); await allow({ ...two.o, dir });
  assert.equal(fs.readdirSync(dir).length, 3);
  assert.deepEqual([tries(dir, one.heard.answered), tries(dir, two.heard.answered)], [true, true], 'each shell has its own');
});

test('nothing is allowed by another word, a closed terminal, or where no person or no shell takes the answer', async (t) => {
  const dir = folder(t);
  for (const types of ['yes', '', 'fleet-prod2', null]) { const { heard, o } = terminal(types); await assert.rejects(allow({ ...o, dir }), /nothing was allowed/); assert.equal(heard.answered, ''); }
  const without = [terminal('fleet-prod', { input: { isTTY: undefined } }).o, { ...terminal('fleet-prod').o, terminal: new PassThrough() }];
  for (const o of without) await assert.rejects(allow({ ...o, dir }), (e) => /no terminal here/.test(e.message) && /An agent asks the owner/.test(e.message) && e.message.includes(HOW) && /in a test environment, leave this step out/.test(e.message));
  await assert.rejects(allow({ ...terminal('fleet-prod', { answer: { isTTY: true } }).o, dir }), (e) => /has to keep the answer/.test(e.message) && e.message.includes(HOW));
  assert.ok(!fs.existsSync(dir));
});

test('a by-hand recipe tried in a test environment, without its lines for the yes, is asked about nowhere', () => {
  const page = fs.readFileSync(path.join(ROOT, 'docs/standards/kubernetes.md'), 'utf8').replaceAll('fleet-prod', 'fleet-env-mine');
  let seen = 0;
  for (const [, block] of page.matchAll(/```bash\n([^]*?)```/g)) for (const line of block.split('\n').filter((l) => !l.includes('FLEET_PROD_ALLOWED') && !/^ *(#|k\(\))/.test(l))) {
    for (const [, tool, rest] of line.replaceAll(/(^|\| | '|do )k (?=exec )/g, '$1npm run k8s -- kubectl -n fleet-env-mine ').matchAll(/npm run (?:-s )?k8s -- (kubectl|helm) ([^\n<|>]*)/g)) { seen++; free(`${tool} ${rest.trim()}`); }
  }
  assert.ok(seen > 12, `${seen} commands`);
  // Who tries one is told so, on the page, in the rules for agents and by the refusal itself.
  for (const f of ['docs/standards/kubernetes.md', 'docs/standards/agent-tooling.md']) assert.ok(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\s+/g, ' ').includes('leave out its `prod allow` and `export FLEET_PROD_ALLOWED` lines'), f);
});

test('every by-hand recipe that changes production, in the documents and in what the tool says, asks for the yes first', () => {
  const docs = ['docs/standards/kubernetes.md', 'docs/hosting.md', 'deploy/docker/README.md'].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8'));
  let seen = 0;
  for (const block of docs.flatMap((d) => [...d.matchAll(/```bash\n([^]*?)```/g)].map((m) => m[1]))) {
    const line = [...block.matchAll(/npm run (?:-s )?k8s -- (kubectl|helm) ([^\n<|>;]*)/g)].find(([, tool, rest]) => rest.includes('fleet-prod') && (rest.includes('"$@"') || whyAsk(tool, rest.trim().split(/\s+/)) !== null));
    if (!line) continue;
    seen++;
    assert.ok(block.indexOf(HOW.split(' && ')[0]) !== -1 && block.indexOf(HOW.split(' && ')[0]) < block.lastIndexOf('fleet-prod'), line[0]);
    assert.ok(block.includes(`export ${YES}`), line[0]);
  }
  assert.ok(seen >= 3, 'the domains, the vault\'s key and the restore');
  assert.ok(fs.readFileSync(path.join(ROOT, 'tools/k8s/cli.mjs'), 'utf8').includes(HOW), 'the help says it too');
});
