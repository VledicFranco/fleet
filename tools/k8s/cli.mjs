#!/usr/bin/env node
// `npm run k8s -- <command>`: Fleet on the local Kubernetes cluster (ADR-015, docs/standards/kubernetes.md).
import { parseArgs } from 'node:util';
import { Failure, helm, kubectl, refuseOtherCluster } from './kube.mjs';
import { clusterUp } from './cluster.mjs';
import { down, inPod, ls, namespaceOf, up } from './env.mjs';
import { PROD, deploy, release, secrets, status } from './prod.mjs';

const HELP = `npm run k8s -- <command>

Test environments (yours to use; they never touch production)
  env up [name]       this worktree as it is, uncommitted edits included, in an environment of its own; run it again
                      after an edit. The name defaults to the branch. --seed: a fake account and a worker.
                      --stores: MongoDB and Postgres too. --ttl 8h: when it is removed
  env ls              every environment, its address and when it expires
  env status [name]   what its hub, nodes and datastores say
  env logs [name]     the hub's log (--node: the node's)
  env sh [name]       a shell in the hub's pod (--node: the node's); after --: one command instead
  env down [name]     remove it

Production (the owner's live Fleet: ask first, CLAUDE.md «Irreversible»)
  prod status         what runs (read only)
  prod logs           the hub's log (--node: the node's; read only)
  prod release [ref]  canary release of Fleet's code, origin/main by default
  prod deploy         a new image or chart, from a commit on origin/main: rehearsed, then rolled out or rolled back
  prod secrets <file> load the tokens and passwords from an env file

  cluster up          create or start the cluster (--prod-port, --work; --data <prefix>: other volumes
                      than production's, to rehearse)
  kubectl ... | helm ...   the real tools, pinned to Fleet's cluster (never run them bare)`;

const argv = process.argv.slice(2);
// Never INIT_CWD: everything started under an `npm run` inherits it, and it can name another checkout.
const cwd = process.cwd();
async function main() {
  if (argv[0] === 'kubectl' || argv[0] === 'helm') {
    refuseOtherCluster(argv);
    return (argv[0] === 'kubectl' ? kubectl : helm)(argv.slice(1), { show: true, stdin: true });
  }
  const dash = argv.indexOf('--');
  const rest = dash === -1 ? [] : argv.slice(dash + 1);
  const { values: o, positionals: [area, cmd, arg] } = parseArgs({ args: dash === -1 ? argv : argv.slice(0, dash), allowPositionals: true, options: {
    seed: { type: 'boolean' }, stores: { type: 'boolean' }, ttl: { type: 'string' }, node: { type: 'boolean' }, 'prod-port': { type: 'string' }, work: { type: 'string' }, data: { type: 'string' } } });
  const pod = `deploy/${o.node ? 'node' : 'hub'}`;
  switch (`${area} ${cmd}`) {
    case 'cluster up': return clusterUp({ ...(o['prod-port'] ? { prodPort: Number(o['prod-port']) } : {}), ...(o.work ? { work: o.work } : {}), data: o.data });
    case 'env up': return up(arg, { cwd, ttl: o.ttl, stores: o.stores, seed: o.seed });
    case 'env ls': return ls();
    case 'env down': return down(arg, cwd);
    case 'env status': return inPod(namespaceOf(arg, cwd), ['status']);
    case 'env logs': return kubectl(['-n', namespaceOf(arg, cwd), 'logs', pod, '--tail=200'], { show: true });
    case 'env sh': return kubectl(['-n', namespaceOf(arg, cwd), 'exec', '-i', ...(rest.length ? [] : ['-t']), pod, '--', ...(rest.length ? rest : ['bash'])], { show: true, stdin: true });
    case 'prod status': return status();
    case 'prod logs': return kubectl(['-n', PROD, 'logs', pod, '--tail=200'], { show: true });
    case 'prod release': return release(arg);
    case 'prod deploy': return deploy({ cwd });
    case 'prod secrets': if (arg) return secrets(arg); break;
    default:
  }
  console.log(HELP);
  process.exitCode = area && area !== 'help' ? 2 : 0;
}
try { await main(); } catch (e) {
  if (!(e instanceof Failure) && !/^ERR_PARSE_ARGS/.test(e.code ?? '')) throw e;
  console.error(`k8s: ${e.message}`);
  process.exitCode = 1;
}
