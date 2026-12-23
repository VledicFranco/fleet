// How busy this computer was while local CI ran, said before a run and next to its red verdict, and kept with it, so that
// whoever reads a red knows it without asking anybody (docs/standards/local-ci.md). It only tells: no verdict, limit or
// number of shards turns on it, and nothing runs again because of it.
import os from 'node:os';

/** This computer's CPU so far, in seconds of a core: how long its cores were idle, whoever used them else, Docker's VM too. */
export const reading = (cpus = os.cpus(), at = performance.now()) => ({ at: at / 1000, cores: cpus.length, idle: cpus.reduce((a, c) => a + c.times.idle, 0) / 1000 });
/** How many of its cores were taken between two readings, on average. */
export const taken = (a, b) => (b.at > a.at ? Math.min(b.cores, Math.max(0, b.cores - (b.idle - a.idle) / (b.at - a.at))) : 0);
/** How many are taken now: over half a second, as a system counts them in steps of up to 16 ms. */
export async function takenNow(read = reading, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const from = read();
  await sleep(500);
  return taken(from, read());
}

/** The line a lane ends with: the most CPU its container may have by then (cgroup v2's cpu.max), and what it had, in microseconds. */
export const cpuLine = (nonce) => `printf '@@${nonce} cpu %s %s\\n' "$(cat /sys/fs/cgroup/cpu.max </dev/null 2>/dev/null)" "$(sed -n 's/^usage_usec //p' /sys/fs/cgroup/cpu.stat </dev/null 2>/dev/null)"`;
/**
 * That line read back: the CPU `seconds` the lane had, and to how many cores it was `held` (null: to none). A run gives a
 * container no such limit, so one it was held to came from outside. Null when the kernel does not say (cgroup v1), or
 * the lane never got to its end.
 */
export function cpuOf(output, nonce) {
  const m = new RegExp(`^@@${nonce} cpu (max|\\d+) (\\d+) (\\d+)$`, 'm').exec(output);
  return m ? { seconds: Math.round(Number(m[3]) / 1e6), held: m[1] === 'max' ? null : Math.round((Number(m[1]) / Number(m[2])) * 100) / 100 } : null;
}

const cores = (n) => (n < 9.95 ? n.toFixed(1) : String(Math.round(n)));
/** What a run says before its lanes start, or null: that other work has a quarter of the computer or more. */
export const before = (busy, all) => (busy >= all / 4 ? `other work takes ${cores(busy)} of this computer's ${all} cores: this run is slower beside it` : null);

/**
 * What the computer did while the lanes ran, for the run's record and its line: its `cores`, how many `others` had on
 * average (all that was taken but what the lanes had; null when a lane did not say), and what was taken `before`.
 */
export function during({ from, to, lanes, busy }) {
  const said = lanes.every((l) => l.cpu);
  const ours = lanes.reduce((a, l) => a + (l.cpu?.seconds ?? 0), 0) / Math.max(1, to.at - from.at);
  const round = (n) => Math.round(n * 10) / 10;
  return { cores: to.cores, before: round(busy), others: said ? round(Math.max(0, taken(from, to) - ours)) : null };
}
/** What a red run says of it next to its verdict: how much other work had, and which lanes something outside held back. */
export function words(load, lanes) {
  const held = lanes.filter((l) => l.cpu && l.cpu.held !== null).map((l) => `${l.name} to ${l.cpu.held}`);
  return [
    load.others === null ? `other work took ${cores(load.before)} of this computer's ${load.cores} cores before this run; a lane that did not end leaves the rest unsaid` : `other work took ${cores(load.others)} of this computer's ${load.cores} cores while this run worked`,
    ...(held.length ? [`something outside this run held its containers to fewer cores (docker update): ${held.join(', ')}`] : []),
  ].join('; ');
}
