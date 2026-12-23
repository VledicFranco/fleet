// How a terminal's process ends on Windows (N-14), which has no signals: node-pty throws for any of them. A stop closes the terminal's
// console, and Windows itself tells each process attached to it (SIGHUP, as Node says it): one at a time, the newest first, each with 5 s
// before Windows ends it and tells the next (measured). That is the process of this terminal and what it started that kept its console:
// which ones is the console's own list in the system, never a number Fleet looked up, so it can be nobody else's but one that attached
// itself to that very console. One that left it (started detached, or with a console of its own) is not in it and lives on. A terminal's
// process that has not ended after its grace is ended by its pid, which is its own as long as node-pty holds the process open (conpty.cc,
// SetupExitCallback: until it has seen it end).
// Three things of node-pty 1.1.0 are kept away from here, each seen on Windows 11 build 26300 with processes of a test's own:
//   - its kill() also ends a list of pids it asks another process for. Where this terminal's process ended before that one could ask, it ends
//     its bare pid 5 s later; a freed pid was another process's again after 2.3 s. And where it could ask, it ends all of it within some 40 ms.
//   - it says that the terminal exited a second after that kill(), whether or not the process has (`exitCode` is undefined then).
//   - two processes ending in one moment can crash this one (conpty.cc, remove_pty_baton, called by a thread each with no lock): eight consoles
//     closed at once did within three rounds, eight closed 150 ms apart did not in 20.
import os from 'node:os';

/** What is used of node-pty's Windows terminal, its insides (`_agent`) included: its version is pinned, and winstop.test.ts runs its own code. */
export interface WindowsPty {
  readonly pid: number;
  kill(): void;
  onExit(cb: (e: { exitCode: number }) => void): unknown;
  readonly _agent: {
    /** Set once the process has ended, by the thread that waits for it. */
    readonly exitCode: number | undefined;
    readonly inSocket: { on(event: 'error', cb: () => void): unknown };
    /** The pids its kill() ends beside closing the console. */
    _getConsoleProcessList(): Promise<number[]>;
  };
}

/** The end of a terminal's process, as pty.ts asks for it and is told of it. */
export interface WindowsEnd {
  /** Set once the process has ended. */
  readonly exit: { exitCode: number } | null;
  /** Its console is closed, or its process was told to end: nothing may be typed into it or resized (that uses what was freed). */
  readonly ending: boolean;
  /** SIGHUP, the default: closes the console. Any other signal ends the process too, at once. */
  kill(signal?: string): void;
  onExit(cb: (e: { exitCode: number }) => void): () => void;
}

/** How often an end is looked for once one was asked for, or node-pty said no more than that the terminal closed. */
const LOOK_MS = 100;
/** Time between the starts of two stops. */
const TURN_MS = 150;

/**
 * Whether closing a console returns at once: from Windows 11 24H2 (build 26100) on. Before, it waits until all in the console have ended,
 * and the whole node with it (learn.microsoft.com/windows/console/closepseudoconsole).
 */
const closesAtOnce = (release: string) => Number(release.split('.')[2]) >= 26_100;

/** The end of node-pty's terminal `p`. `release` and `terminate` (ends one process by its pid) are for tests. */
export function windowsEnd(p: WindowsPty, o: { release?: string; terminate?: (pid: number) => void } = {}): WindowsEnd {
  const { release = os.release(), terminate = (pid: number) => { process.kill(pid, 'SIGKILL'); } } = o;
  const agent = p._agent;
  let exit: { exitCode: number } | null = null, ending = false, looking: NodeJS.Timeout | undefined;
  const told = new Set<(e: { exitCode: number }) => void>();
  // Its kill() closes the console and ends nobody by a pid.
  agent._getConsoleProcessList = () => Promise.resolve([]);
  // A paste still on its way fails when the console goes; unheard, that ends the node.
  agent.inSocket.on('error', () => {});
  /** Tells the exit once the process has ended, whatever node-pty said of the terminal. */
  const look = () => {
    if (exit || agent.exitCode === undefined) return;
    exit = { exitCode: agent.exitCode };
    clearInterval(looking);
    for (const cb of [...told]) cb(exit);
  };
  const lookOn = () => { look(); if (!exit) looking ??= setInterval(look, LOOK_MS).unref(); };
  p.onExit(lookOn);
  return {
    get exit() { return exit; },
    get ending() { return ending; },
    kill(signal = 'SIGHUP') {
      lookOn(); // it may have ended with nobody told yet: its pid is not its own any more
      if (exit) return;
      const first = !ending, closes = closesAtOnce(release);
      ending = true;
      if (first && closes) p.kill();
      // In a step of its own: an end that waits to be told to this process is told first.
      if (signal !== 'SIGHUP' || !closes) setImmediate(() => { look(); if (!exit) try { terminate(p.pid); } catch { /* it ended */ } });
    },
    onExit(cb) { told.add(cb); return () => { told.delete(cb); }; },
  };
}

let turns = Promise.resolve();
/** Waits for this stop's turn: sessions stopped together, as when the node stops, end one after another, each with its whole grace. */
export function stopTurn(): Promise<void> {
  const mine = turns;
  turns = mine.then(() => new Promise((r) => { setTimeout(r, TURN_MS); }));
  return mine;
}
