// The only door to Kubernetes for this repository's tools (ADR-015). Every kubectl and helm call names Fleet's own
// kubeconfig file and context, and KUBECONFIG is dropped from the environment: the owner's default context may be a
// company's production cluster, and nothing here can ever reach it.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const CLUSTER = 'fleet';
export const CONTEXT = `k3d-${CLUSTER}`;
export const KUBECONFIG = path.join(os.homedir(), '.kube', 'fleet.yaml');
export const CHART = path.join(ROOT, 'deploy', 'helm', 'fleet');

export class Failure extends Error {}
/** A command as a failure names it: without the flags every call has, which hold this user's home folder. */
const named = (cmd, args) => `${cmd} ${args.slice(args[0] === '--kubeconfig' ? 4 : 0).slice(0, 6).join(' ')} …`;

/**
 * Runs a program without a shell. Returns stdout; throws Failure with what it said. `show`: straight to the terminal.
 * `stdin`: true for this process's own, or an open file; `out`: an open file that gets stdout (a dump, however large).
 */
export function run(cmd, args, { input, show = false, stdin = false, out, cwd = ROOT, env = process.env, binary = false } = {}) {
  const r = spawnSync(cmd, args, { input, cwd, env, maxBuffer: 1 << 30, windowsHide: true, stdio: [input !== undefined ? 'pipe' : stdin === true ? 'inherit' : stdin || 'ignore', out ?? (show ? 'inherit' : 'pipe'), show ? 'inherit' : 'pipe'] });
  if (r.error) throw new Failure(r.error.code === 'ENOENT' ? `${cmd} is not installed (docs/standards/kubernetes.md, «Setup»)` : `${cmd}: ${r.error.message}`);
  if (r.status !== 0) throw new Failure(`${named(cmd, args)} failed (${r.status ?? r.signal})\n${show ? '' : `${r.stderr}`.trim().slice(-3000)}`);
  if (show || out !== undefined) return '';
  return binary ? r.stdout : r.stdout.toString('utf8');
}

/** The same without waiting, for calls that can run side by side; rejects with Failure. */
export function runAsync(cmd, args, { input, env }) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: ROOT, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const out = []; const err = [];
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => err.push(d));
    p.on('error', (e) => reject(new Failure(`${cmd}: ${e.message}`)));
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out).toString('utf8')) : reject(new Failure(`${named(cmd, args)} failed (${code})\n${Buffer.concat(err).toString('utf8').trim().slice(-3000)}`))));
    p.stdin.on('error', () => {}); // it exited before reading: its exit code says why
    p.stdin.end(input);
  });
}

const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(KUBECONFIG$|HELM_KUBE|HELM_NAMESPACE$)/i.test(k)));

/** The flags that pin a call to Fleet's cluster (exported for the test that proves every call has them). */
export const kubectlPin = () => ['--kubeconfig', KUBECONFIG, '--context', CONTEXT];
export const helmPin = () => ['--kubeconfig', KUBECONFIG, '--kube-context', CONTEXT];

/** A flag that never has the next argument as its value: `-it`, or one written with its value. */
const WHOLE = /^(-[it]+|--(stdin|tty|rm|quiet)|--[^=]+=.*)$/s;
/** What kubectl or helm reads itself: after `--` it is a pod's own command, but only when that `--` is not itself a flag's value (`-n --`). */
export function ownArgs(args) {
  const dash = args.findIndex((a, i) => a === '--' && (!args[i - 1]?.startsWith('-') || WHOLE.test(args[i - 1])));
  return dash === -1 ? args : args.slice(0, dash);
}

/**
 * A pass-through command may not undo the pin: the last such flag would win. `config` could rewrite where Fleet's context
 * points. What it may do on Fleet's cluster is asked after this (guard.mjs).
 */
export function refuseOtherCluster(args) {
  const own = ownArgs(args);
  // The short -s is --server, also behind other one-letter switches (-As); letters that take a value end such a group.
  const bad = own.find((a) => a === 'config' || /^--(kubeconfig|context|kube-context|cluster|server|kube-apiserver|token|kube-token|user)(=|$)/.test(a) || /^-[^-nolcLvk]*s/.test(a));
  if (bad) throw new Failure(`${bad}: these commands only ever reach Fleet's own cluster (a command for a pod goes after the pod's name and --)`);
}

function needCluster() {
  if (!fs.existsSync(KUBECONFIG)) throw new Failure('there is no Fleet cluster on this computer yet: npm run k8s -- cluster up');
}
export function kubectl(args, opts = {}) { needCluster(); return run('kubectl', [...kubectlPin(), ...args], { ...opts, env: cleanEnv() }); }
export function helm(args, opts = {}) { needCluster(); return run('helm', [...helmPin(), ...args], { ...opts, env: cleanEnv() }); }
export function kubectlAsync(args, opts = {}) { needCluster(); return runAsync('kubectl', [...kubectlPin(), ...args], { ...opts, env: cleanEnv() }); }
/** `kube`: another way to reach a cluster, for the tests (so in backup.mjs and restore.mjs). */
export const kubeJson = (args, kube = kubectl) => JSON.parse(kube([...args, '-o', 'json']));
export const git = (args, opts) => run('git', args, opts).trim();
