#!/usr/bin/env node
// `npm run k8s -- <command>`: Fleet on the local Kubernetes cluster (ADR-015, docs/standards/kubernetes.md).
import { parseArgs } from 'node:util';
import { backup, backupFolder } from './backup.mjs';
import { Failure, kubectl } from './kube.mjs';
import { clusterUp } from './cluster.mjs';
import { down, inPod, ls, namespaceOf, ownEnv, up } from './env.mjs';
import { allow, passThrough } from './guard.mjs';
import { look } from './look.mjs';
import { PROD, deploy, release, secrets, status } from './prod.mjs';
import { restore } from './restore.mjs';

const HELP = `npm run k8s -- <command>

Test environments (yours to use; they never touch production)
  env up [name]       this worktree as it is, uncommitted edits included, in an environment of its own; run it again
                      after an edit. The name defaults to the branch. --seed: a fake account and a worker.
                      --stores: MongoDB and Postgres too. --ttl 8h: when it is removed
  env ls              every environment, its address and when it expires
  env status [name]   what its hub, nodes and datastores say
  env look [name]     its computers, sessions, Lysica and the hub's failures of the last hour
  env logs [name]     the hub's log (--node: the node's)
  env sh [name]       a shell in the hub's pod (--node: the node's); after --: one command instead
  env backup [name]   a backup of it, taken as production's is, in the folder --to <folder>
  env restore [name]  its data replaced by that of --from <backup> (--vault-key <file>: opens the vault too)
  env down [name]     remove it

Production (the owner's live Fleet: ask first, CLAUDE.md «Irreversible»)
  prod status         what runs (read only)
  prod look           for who checks a release: its computers, sessions, Lysica and the hub's failures of the last hour,
                      with no secret, no word of a session, no account's name and no path (read only)
  prod logs           the hub's log (--node: the node's; read only)
  prod release [ref]  canary release of Fleet's code, origin/main by default
  prod deploy         a new image or chart, from a commit on origin/main: rehearsed, then rolled out or rolled back
  prod secrets <file> load the tokens and passwords from an env file
  prod backup [dir]   a backup of its data while it runs, opened before it counts; the last 7 are kept. The folder
                      defaults to FLEET_BACKUP_DIR. Once that is set, release and deploy take one first, and stop when
                      it fails (--even-without-backup: go on). To restore one: docs/standards/kubernetes.md

  prod allow          a person's yes to changing it by hand (below), asked at a terminal, for one shell, until 15 minutes
                      after the last command: FLEET_PROD_ALLOWED=$(npm run -s k8s -- prod allow) && export FLEET_PROD_ALLOWED

  cluster up          create or start the cluster (--prod-port, --work; --data <prefix>: other volumes
                      than production's, to rehearse)
  kubectl ... | helm ...   the real tools, pinned to Fleet's cluster (never run them bare). They read production, but for
                      its Secrets; what changes it, or could, is refused until «prod allow». In a test environment: -n fleet-env-<name>`;

const argv = process.argv.slice(2);
// Never INIT_CWD: everything started under an `npm run` inherits it, and it can name another checkout.
const cwd = process.cwd();
async function main() {
  if (argv[0] === 'kubectl' || argv[0] === 'helm') return passThrough(argv[0], argv.slice(1));
  const dash = argv.indexOf('--');
  const rest = dash === -1 ? [] : argv.slice(dash + 1);
  const { values: o, positionals: [area, cmd, arg] } = parseArgs({ args: dash === -1 ? argv : argv.slice(0, dash), allowPositionals: true, options: {
    seed: { type: 'boolean' }, stores: { type: 'boolean' }, ttl: { type: 'string' }, node: { type: 'boolean' }, 'prod-port': { type: 'string' }, work: { type: 'string' }, data: { type: 'string' },
    to: { type: 'string' }, from: { type: 'string' }, 'vault-key': { type: 'string' }, 'even-without-backup': { type: 'boolean' } } });
  const pod = `deploy/${o.node ? 'node' : 'hub'}`;
  const goOn = o['even-without-backup'];
  switch (`${area} ${cmd}`) {
    case 'cluster up': return clusterUp({ ...(o['prod-port'] ? { prodPort: Number(o['prod-port']) } : {}), ...(o.work ? { work: o.work } : {}), data: o.data });
    case 'env up': return up(arg, { cwd, ttl: o.ttl, stores: o.stores, seed: o.seed });
    case 'env ls': return ls();
    case 'env down': return down(arg, cwd);
    case 'env status': return inPod(namespaceOf(arg, cwd), ['status']);
    case 'env look': return look(namespaceOf(arg, cwd));
    case 'env logs': return kubectl(['-n', namespaceOf(arg, cwd), 'logs', pod, '--tail=200'], { show: true });
    case 'env sh': return kubectl(['-n', namespaceOf(arg, cwd), 'exec', '-i', ...(rest.length ? [] : ['-t']), pod, '--', ...(rest.length ? rest : ['bash'])], { show: true, stdin: true });
    case 'env backup': if (o.to) return backup(ownEnv(arg, cwd), backupFolder(o.to)); break;
    case 'env restore': return restore(ownEnv(arg, cwd), { from: o.from, keyFile: o['vault-key'] });
    case 'prod status': return status();
    case 'prod look': return look(PROD);
    case 'prod allow': return allow();
    case 'prod logs': return kubectl(['-n', PROD, 'logs', pod, '--tail=200'], { show: true });
    case 'prod backup': return backup(PROD, backupFolder(arg));
    case 'prod release': return release(arg, { goOn });
    case 'prod deploy': return deploy({ cwd, goOn });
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
