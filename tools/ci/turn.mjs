// Full runs of local CI take turns (docs/standards/local-ci.md): two at once starve each other until good tests fail.
// The turn is a container of one fixed name per repository. Docker gives a name to one container, so of two runs that
// ask in the same instant one gets it; and the container lives on its run's input, so it ends with that run, also when
// the run is killed outright: no lock file is left behind, and no pid that another process may have by then is trusted.
import { spawn, spawnSync } from 'node:child_process';
import { Failure, run } from '../k8s/kube.mjs';
import { DEAD_MS, runName } from './plan.mjs';

/** A full run waits at most this long for its turn. */
export const WAIT_MS = 2 * 3_600_000;
const minutes = (ms) => (ms < 90_000 ? `${Math.max(0, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);

/**
 * What a full run does about the one whose turn it is. That one is `what`, took its turn at `at` (this computer's
 * clock), and its container is in `status`. One that cannot be alive any more is put out of the way: its container
 * ended and stayed, is past DEAD_MS, or was killed in the instant between being made and started (it never ends then).
 */
export function decide({ what, at, status }, asked, now) {
  if (status === 'exited' || status === 'dead') return { do: 'remove', say: `the full run of ${what} is over and left its turn behind: taking it` };
  if (!(now - at <= (status === 'created' ? 60_000 : DEAD_MS))) return { do: 'remove', say: `the full run of ${what} is long dead: taking its turn` };
  if (now - asked > WAIT_MS) return { do: 'give up', say: `no turn within ${minutes(WAIT_MS)}, and the full run of ${what} is under way: nothing was verified` };
  return { do: 'wait', say: `waiting for the full run of ${what}, under way for ${minutes(now - at)} (FLEET_CI_NO_WAIT=1 runs beside it)` };
}

/**
 * Waits until no other full run of this repository is under way, saying whose it waits for at once and then every
 * minute. Returns the id of the container that is this run's turn. With `wait` false it never waits: null, and no
 * turn, while another run has it.
 */
export async function takeTurn(docker, what, { wait = true, say = console.log, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const asked = now();
  for (let told = -Infinity; ; await sleep(2000)) {
    const mine = await docker.ask(what, now());
    if (mine) {
      // With the turn, no other full run is under way: what is left of one is of a run killed outright, still working.
      const ended = docker.clear();
      if (ended) say(`ended ${ended} check${ended === 1 ? '' : 's'} that a full run killed outright left working`);
      if (now() - asked >= 5000) say(`its turn after ${minutes(now() - asked)}`);
      return mine;
    }
    const held = docker.holder();
    if (!wait) {
      say(`not waiting for the full run of ${held?.what ?? 'another worktree'}: both will be slow, and a test that fails now may be a good one`);
      return null;
    }
    // No holder to see: it just ended. Were the name never free, this run would still not ask for ever.
    const next = held ? decide(held, asked, now()) : now() - asked > WAIT_MS ? { do: 'give up', say: `no turn within ${minutes(WAIT_MS)}: nothing was verified` } : null;
    if (!next) continue;
    if (next.do === 'give up') throw new Failure(next.say);
    if (next.do === 'remove' || now() - told >= 60_000) { say(next.say); told = now(); }
    if (next.do === 'remove') docker.remove(held.id);
  }
}

/**
 * How a run begins its checks: a full one (`full`) takes its turn first (takeTurn's options), then the run is named.
 * The name says when (plan.mjs runName), and run.mjs's sweep takes the run's containers and ref for dead DEAD_MS after
 * it: the wait for a turn is never part of that age. Returns the turn (null without one) and the name.
 */
export async function begin(docker, what, { full, nonce, now = Date.now, ...o }) {
  const mine = full ? await takeTurn(docker, what, { ...o, now }) : null;
  return { mine, id: runName(nonce, now()) };
}

/**
 * What to say of a run that no longer has the turn it took (`mine`), or null. Its container is gone while the run goes
 * on: Docker ended it, or somebody removed it. Another full run may have had the turn since and ended this one's checks.
 */
export const lostTurn = (docker, mine) => (mine && !docker.has(mine) ? 'this run lost its turn, and with it maybe its checks: nothing was verified, run it again' : null);

/** The turn as Docker keeps it: `name` is the container's, and the label of the holder's other containers. */
export function dockerTurn(name, tag) {
  const quietly = (args) => spawnSync('docker', args, { stdio: 'ignore', windowsHide: true });
  return {
    /** The id of this run's turn, or null while another run has it. It is given back as this process ends. */
    ask: (what, at) => new Promise((resolve, reject) => {
      const p = spawn('docker', ['run', '--rm', '--init', '-i', '--name', name, '--network', 'none', '--label', 'fleet-ci', '--label', `fleet-ci.what=${what}`, '--label', `fleet-ci.at=${at}`,
        tag, 'sh', '-c', 'hostname; exec cat'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      let err = '';
      p.stdin.on('error', () => {});
      p.stderr.on('data', (d) => { err += d; });
      p.stdout.once('data', (d) => resolve(String(d).trim())); // a container's host name is its id
      p.on('error', (e) => reject(new Failure(`docker: ${e.message}`)));
      p.on('close', () => (/is already in use/.test(err) ? resolve(null) : reject(new Failure(`could not take the turn of a full run: ${err.trim()}`))));
    }),
    /** The run whose turn it is, or null. */
    holder: () => {
      const r = spawnSync('docker', ['inspect', '--format', '{{.Id}}\n{{.State.Status}}\n{{index .Config.Labels "fleet-ci.at"}}\n{{index .Config.Labels "fleet-ci.what"}}', name], { encoding: 'utf8', windowsHide: true });
      if (r.status !== 0) return null;
      const [id, status, at, what] = r.stdout.trim().split('\n');
      return { id, status, at: Number(at), what };
    },
    has: (id) => spawnSync('docker', ['inspect', '--format', '{{.State.Running}}', id], { encoding: 'utf8', windowsHide: true }).stdout?.trim() === 'true',
    /** By its id: the name may be another run's by now. */
    remove: (id) => { quietly(['rm', '-f', id]); },
    /** Ends the containers a run killed outright left working, and says how many. */
    clear: () => {
      const left = run('docker', ['ps', '-aq', '--filter', `label=fleet-ci=${name}`]).split('\n').filter(Boolean);
      if (left.length) quietly(['rm', '-f', ...left]);
      return left.length;
    },
  };
}
