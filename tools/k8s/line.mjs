// How kubectl and helm read a command line: which word is the verb, which flag has the next word as its value, and where what
// is meant for a pod begins. What this cannot tell for certain it says, and guard.mjs then asks a person, kube.mjs refuses.
const set = (words) => new Set(words.trim().split(/\s+/));

/**
 * The flags of what may change a test environment (guard.mjs `CHANGES`), as kubectl 1.35 and 1.36 and helm 3.19 have them. `takes`: its
 * value may be the next word. `alone`: it never is, in any command of that tool. `root`: the ones alone that are known before the
 * verb too. A flag in no list is not known. To `kubectl logs`, -f and -p are alone: they stand under `takes`, for logs only reads.
 */
export const FLAGS = {
  kubectl: {
    takes: set(`-n --namespace -v --v --vmodule --as --as-group --as-uid --as-user-extra --cache-dir --certificate-authority --client-certificate --client-key
      --log-flush-frequency --password --profile --profile-output --request-timeout --tls-server-name --username
      -c --container --containers -e --env -f --filename -k --kustomize -l --selector -o --output -p --patch -r --replicas --address --aggregation-rule --annotation --annotations --audience
      --bound-object-kind --bound-object-name --bound-object-uid --cert --class --cluster-ip --clusterip --clusterrole --copy-to --cpu --current-replicas --custom --default-backend --description --detach-keys
      --docker-email --docker-password --docker-server --docker-username --duration --external-ip --external-name --field-manager --field-selector --for --from --from-env-file --from-file --from-literal
      --grace-period --group --hard --image --image-pull-policy --key --keys --labels --limits --load-balancer-ip --max --max-unavailable --memory --min --min-available --name --node-port
      --non-resource-url --override-type --overrides --patch-file --pod-running-timeout --port --preemption-policy --prefix --protocol --raw --requests --resource --resource-name --resource-version
      --restart --retries --role --rule --schedule --scopes --serviceaccount --session-affinity --set-image --subresource --target --target-port --tcp --template --timeout --to-revision --type --value --verb`),
    alone: set(`-h --help --disable-compression --insecure-skip-tls-verify --match-server-version --warnings-as-errors
      -A --all-namespaces -R --recursive -i --stdin --interactive -t --tty -q --quiet --all --allow-missing-template-keys --append-hash --arguments-only --attach --cascade --command --dry-run --edit --expose
      --force --global-default --ignore-not-found --keep-annotations --keep-init-containers --keep-labels --keep-liveness --keep-readiness --keep-startup --leave-stdin-open --list --local --no-preserve
      --now --output-patch --overwrite --privileged --replace --resolve --rm --same-node --save-config --share-processes --show-managed-fields --validate --wait --windows-line-endings`),
    root: set('--disable-compression --insecure-skip-tls-verify --match-server-version --warnings-as-errors'),
  },
  helm: {
    takes: set(`-n --namespace --burst-limit --kube-as-group --kube-as-user --kube-ca-file --kube-tls-server-name --qps --registry-config --repository-cache --repository-config
      -f --values -l --labels -o --output --ca-file --cascade --cert-file --description --filter --history-max --key-file --keyring --name-template --password --post-renderer --post-renderer-args --repo
      --set --set-file --set-json --set-literal --set-string --timeout --username --version`),
    alone: set(`-h --help --debug --kube-insecure-skip-tls-verify
      -g --generate-name -i --install --atomic --cleanup-on-fail --create-namespace --dependency-update --devel --disable-openapi-validation --dry-run --enable-dns --force --hide-notes --hide-secret
      --ignore-not-found --insecure-skip-tls-verify --keep-history --logs --no-hooks --pass-credentials --plain-http --recreate-pods --render-subchart-notes --replace --reset-then-reuse-values --reset-values
      --reuse-values --skip-crds --skip-schema-validation --take-ownership --verify --wait --wait-for-jobs`),
    root: set('--debug --kube-insecure-skip-tls-verify'),
  },
};

/** The verbs with a second word that is one too. */
const IN_TWO = { kubectl: set('rollout create set top apply auth certificate cluster-info plugin alpha'), helm: set('get show inspect repo search dependency dependencies dep plugin registry') };
const HELP = ['-h', '--help'];

/**
 * A command line as the tool reads it: its words up to `--` and the `rest` after it, and its flags as [name, value]. `known`: its
 * first word is certainly the verb, and the second where that is part of it. The tool looks for its verb with the root's flags
 * only: of another one before it, it takes the next word for the value, and of a group (-Rn) it takes none; then it takes the verb
 * out, which gives such a flag another value. So after `stopped`, the first such argument, neither the verb nor what follows is
 * certain. `unknown`: the first flag of which nobody here knows whether the next word is its value. `help`: it only prints its help;
 * a -h of the pod's own command, or one that is a flag's value, does not say so.
 */
export function read(tool, args) {
  const { takes, alone, root } = FLAGS[tool], words = [], flags = [];
  let lead, stopped, unknown, help = false, i = 0;
  const known = () => !stopped || lead >= (IN_TWO[tool].has(words[0]) ? 2 : 1);
  const bare = (name) => {
    flags.push([name]);
    if (!alone.has(name)) unknown ??= args[i];
    if (HELP.includes(name) && !unknown && known()) help = true;
    if (!stopped && !root.has(name)) { lead = words.length; stopped = args[i]; }
  };
  for (; i < args.length && args[i] !== '--'; i++) {
    const arg = args[i];
    if (!/^-./s.test(arg)) words.push(arg);
    else if (arg.startsWith('--')) {
      // kubectl reads --all_namespaces as --all-namespaces.
      const [, name, value] = /^(--[^=]*)(?:=(.*))?$/s.exec(arg.replace(/^[^=]*/, (n) => n.replaceAll('_', '-')));
      if (value !== undefined) flags.push([name, value]);
      else if (takes.has(name)) flags.push([name, args[++i] ?? '']);
      else bare(name);
    } else {
      // Letters may be written together: the first that takes a value has the rest, or the next word.
      for (let at = 1; at < arg.length; at++) {
        const name = `-${arg[at]}`, after = arg.slice(at + 1);
        if (/^=./s.test(after)) { flags.push([name, after.slice(1)]); break; }
        if (takes.has(name)) { flags.push([name, after || (args[++i] ?? '')]); break; }
        bare(name);
      }
    }
  }
  // --help=false after a --help takes it back.
  if (flags.some(([name, value]) => HELP.includes(name) && value !== undefined)) help = false;
  return { words, rest: args.slice(i + 1), flags, known: known(), stopped, unknown, help };
}

/** Whether the argument after this one may be its value: not certainly not. */
function mayTake({ takes, alone }, arg = '') {
  if (!/^-./s.test(arg)) return false;
  if (arg.startsWith('--')) return !arg.includes('=') && !alone.has(arg);
  const at = [...arg].findIndex((c, i) => i > 0 && !alone.has(`-${c}`));
  return at !== -1 && !(takes.has(`-${arg[at]}`) && arg.length > at + 1);
}
/** What kubectl or helm reads itself: up to the first `--` that is certainly not the value of a flag before it (`-n --`; `top -An pod --`, once `pod` is taken out). */
export function ownArgs(tool, args) {
  const dash = read(tool, args).known ? args.findIndex((a, i) => a === '--' && !mayTake(FLAGS[tool], args[i - 1])) : -1;
  return dash === -1 ? args : args.slice(0, dash);
}
