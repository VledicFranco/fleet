// Full runs of local CI take turns (docs/standards/local-ci.md): two at once starve each other until good tests fail.
// The turn is a container of one fixed name per repository. Docker gives a name to one container, so of two runs that
// ask in the same instant one gets it; and the container lives on its run's input, so it ends with that run, also when
// the run is killed outright: no lock file is left behind, and no pid that another process may have by then is trusted.
import { execFile, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { Failure, run } from '../k8s/kube.mjs';
import { DEAD_MS, runName } from './plan.mjs';

/** The container that is a full run's turn: one name per repository (`common`, its .git), whichever worktree runs. */
export const turnName = (common) => `fleet-ci-turn-${crypto.createHash('sha256').update(common.toLowerCase()).digest('hex').slice(0, 8)}`;
/** A full run waits at most this long for its turn. */
export const WAIT_MS = 2 * 3_600_000;
const minutes = (ms) => (ms < 90_000 ? `${Math.max(0, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);
/** What a partial run says beside a full run under way: it yields the CPU to that one (cpuWeight). */
const YIELDING = 'this run yields the CPU to it and is slower, so a red timing test or time limit here may be the load, not the code: run it again once that one ends';
/** What a red partial run says of the full runs that had the turn while it worked. */
const YIELDED = 'this run yielded the CPU and was slower, so a red timing test or time limit here may be the load, not the code: run it again once no full run is under way';
/**
 * The CPU shares of a partial run. runc 1.3.2 and later make them a cgroup v2 weight of 10, a tenth of the default 100
 * (opencontainers/cgroups ConvertCPUSharesToCgroupV2Value, a curve: 256 is 35); an older runc makes 50 a weight of 2,
 * lower still. What this computer's Docker gave a lane, and how to read it: docs/standards/local-ci.md. The trade:
 * beside a full run, or any busy container, a partial run's own timing tests may go red (begin's beside() says so next
 * to a red). Should that come often, a middle weight (256, weight 35) is the first thing to try, before any machinery.
 */
export const YIELD_SHARES = 50;
/** What a red partial run says when it saw no full run: its low weight gives way to every busy container (cpuWeight). */
const LOW = `this run had a low CPU weight (--cpu-shares ${YIELD_SHARES}), so it gave way to every busy container, another project's build too, and a red timing test or time limit here may be the load, not the code: docker stats shows what else runs`;
/** What a full run told not to wait says beside the one with the turn: a full run never yields (cpuWeight). */
const SHARING = 'both runs share the CPU and are slower, so a red timing test or time limit in either may be the load, not the code';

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
    const held = await docker.holder();
    if (!wait) {
      say(`not waiting for the full run of ${held?.what ?? 'another worktree'}: ${SHARING}`);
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

/** How often a partial run looks for a full run with the turn while its checks run (begin): one docker inspect a look. */
export const LOOK_MS = 15_000;
/**
 * How long a look waits for Docker to answer (dockerTurn holder): then it is no holder. Below LOOK_MS, so a Docker that
 * does not answer never has two looks of one run waiting at once.
 */
export const ANSWER_MS = 10_000;
/** Calls `look` every `ms` until the function it returns is called; it never keeps the process alive. */
const every = (look, ms) => { const t = setInterval(look, ms); t.unref(); return () => clearInterval(t); };

/**
 * How a run begins its checks: a full one (`full`) takes its turn first (takeTurn's options), then the run is named.
 * The name says when (plan.mjs runName), and run.mjs's sweep takes the run's containers and ref for dead DEAD_MS after
 * it: the wait for a turn is never part of that age. One that takes no turn (--quick, --only) yields the CPU to the full
 * runs (cpuWeight), so it says so when one is under way, and looks again every LOOK_MS while its checks run. A look
 * never holds the checks up: Docker answers it beside them, within ANSWER_MS or as no holder. Returns the turn (null
 * without one), the name, and `beside()`: what a partial run says next to a red verdict, once every look begun has
 * answered (a full run: null). It names every full run that had the turn while it worked, the one under way as it began
 * too, since the reader of a red may see only the last lines; with none, it says the run's low weight gave way to every
 * busy container. Not seen: a full run that held the turn only between two looks (under LOOK_MS), the checks one killed
 * outright left working, and a full run told not to wait that ran beside the one with the turn.
 *
 * `given`: the turn of whoever started this run and has it (stack.mjs). The run works under it, full or not, so it asks
 * for none and yields to nobody: asking, it would wait for its own starter.
 */
export async function begin(docker, what, { full, given = null, nonce, now = Date.now, say = console.log, repeat = every, ...o }) {
  if (given) return { mine: given, id: runName(nonce, now()), beside: async () => null };
  const mine = full ? await takeTurn(docker, what, { ...o, say, now }) : null;
  // A full run never yields (cpuWeight), so it looks for none: told not to wait it shares the CPU (takeTurn says so),
  // and with the turn the holder is itself.
  if (full) return { mine, id: runName(nonce, now()), beside: async () => null };
  // Under way: a full run asking now would wait for it, not take its turn for dead. Kept by its turn container's id, so
  // each full run is named once however often it is seen, and two of the same worktree and commit are two.
  const seen = new Map();
  /** Settles once every look begun so far has answered. */
  let looked = Promise.resolve();
  // A look that fails is no holder, as one Docker does not answer: most looks run on a timer nobody awaits, where a
  // throw or a rejection would end the run with no verdict and no cleanup.
  const look = () => {
    const answer = new Promise((ask) => ask(docker.holder())).catch(() => null).then((held) => {
      if (held && decide(held, now(), now()).do === 'wait') seen.set(held.id, held.what);
    });
    looked = Promise.all([looked, answer]).then(() => {});
    return looked;
  };
  await look();
  if (seen.size) say(`the full run of ${[...seen.values()][0]} is under way: ${YIELDING}`);
  const stop = repeat(look, LOOK_MS);
  const beside = async () => {
    stop();
    await look();
    const names = [...seen.values()];
    if (!names.length) return LOW;
    const who = names.length === 1 ? `full run of ${names[0]}` : `full runs of ${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
    return `the ${who} had the turn while this run worked: ${YIELDED}`;
  };
  return { mine, id: runName(nonce, now()), beside };
}

/**
 * What to say of a run that no longer has the turn it took (`mine`), or null. Its container is gone while the run goes
 * on: Docker ended it, or somebody removed it. Another full run may have had the turn since and ended this one's checks.
 */
export const lostTurn = (docker, mine) => (mine && !docker.has(mine) ? 'this run lost its turn, and with it maybe its checks: nothing was verified, run it again' : null);

/**
 * The CPU weight of a run's containers, as `docker run` arguments, from whether the run is a full one (`full`, the same
 * that decides whether it takes a turn: begin). A partial run (--quick, so ci-local.sh --no-e2e too, and --only) weighs
 * YIELD_SHARES, so the kernel gives the CPU first to the full runs: beside a builder's unit lanes, the timing tests of
 * the one with the turn failed. A full run keeps Docker's default, with the turn or told not to wait without it: the
 * autonomous lane's revert of a red main is one of those, and the most urgent run must not get the least CPU. Never
 * more than the default: more would take the CPU from the owner's live Fleet and other projects. Only a full run takes a
 * turn, so the turn adds nothing here. With the CPU free, a weight changes nothing.
 */
export const cpuWeight = (full) => (full ? [] : ['--cpu-shares', String(YIELD_SHARES)]);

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
    /**
     * The run whose turn it is, or null: none, or no answer from Docker within ANSWER_MS. Asked in a child process this
     * process does not wait on, so the lanes' output is read meanwhile; it never rejects, also when the child cannot be
     * started at all (execFile throws then, as for an errno Node does not give as an 'error' event).
     */
    holder: () => new Promise((resolve) => {
      try {
        execFile('docker', ['inspect', '--format', '{{.Id}}\n{{.State.Status}}\n{{index .Config.Labels "fleet-ci.at"}}\n{{index .Config.Labels "fleet-ci.what"}}', name], { encoding: 'utf8', windowsHide: true, timeout: ANSWER_MS }, (e, out) => {
          if (e) return resolve(null);
          const [id, status, at, what] = out.trim().split('\n');
          resolve({ id, status, at: Number(at), what });
        });
      } catch { resolve(null); }
    }),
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
