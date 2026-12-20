// Ending a PTY's process on Windows, where node-pty's kill() throws when given a signal and, without one, ends the
// process within milliseconds (no time for Claude Code's SessionEnd hooks).
import os from 'node:os';
import type { IPty } from 'node-pty';

/** The part of node-pty's Windows internals used here (node-pty is pinned). */
interface WindowsPty {
  /** Resizes and writes waiting for the first output; one run after the process died throws where nobody catches. */
  _deferreds: unknown[];
  _agent: {
    _useConpty: boolean;
    _useConptyDll: boolean;
    _pty: number;
    /** Set as soon as the process is dead; node-pty reports the exit only once the console has been quiet for 1 s. */
    exitCode: number | undefined;
    inSocket: { on(event: 'error', cb: () => void): void };
    outSocket: { readonly pending: boolean };
    /** ClosePseudoConsole; nothing when the process is dead. Twice, or a resize after it, is a use after free. */
    _ptyNative: { kill(pty: number, useConptyDll: boolean): void };
    /** The thread that reads the output: only node-pty's own kill() ends it. When it ends, node-pty reports the exit. */
    _conoutSocketWorker: { _worker: { terminate(): Promise<unknown> } };
  };
}

/**
 * Closing a console returns at once since Windows 11 24H2 (build 26100). Before, it waits for the processes in it, and
 * that would block the whole node, timers included.
 * https://learn.microsoft.com/windows/console/closepseudoconsole
 */
export function closeReturnsAtOnce(release = os.release()): boolean {
  return Number(release.split('.')[2]) >= 26100;
}

/** Time between two stops: 8 at once crash within some 25 rounds, at 14 ms apart too; 176 rounds at 150 ms did not. */
const STOP_SPACING_MS = 150;
let nextStopAt = 0;

/**
 * Waits for this stop's turn on Windows. node-pty forgets each ended process on a thread of its own, with no lock
 * (conpty.cc, remove_pty_baton): processes ending at the same moment can crash the whole node. So sessions stopped
 * together, as when the node shuts down, start their stops one after another; each keeps its whole grace period.
 */
export async function stopTurn(): Promise<void> {
  const now = performance.now();
  const at = Math.max(now, nextStopAt);
  nextStopAt = at + STOP_SPACING_MS;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

/**
 * The `kill` of a Windows PTY. SIGHUP (the default) closes its console, which is what a closing terminal does there:
 * the processes in the console get a close event (SIGHUP in Node) one after another, the newest first, and Windows
 * ends one that is still running 5 s after its event. Any other signal ends the PTY's process at once and closes the
 * console too. Where closing would block, every signal ends the process and the console is left alone. `onClose` runs
 * first: after it the caller must not write to or resize the terminal.
 */
export function windowsKill(p: IPty, onClose: () => void): (signal?: string) => void {
  const w = p as unknown as WindowsPty;
  const agent = w._agent as WindowsPty['_agent'] | undefined;
  // Otherwise (Windows before 1903, or other internals after an upgrade) node-pty's own kill: no grace, but it ends.
  const known = !!agent?._useConpty && !!agent._ptyNative?.kill && !!agent.inSocket && !!agent.outSocket
    && !!agent._conoutSocketWorker?._worker && !!w._deferreds;
  let closed = false;
  return (signal = 'SIGHUP') => {
    const first = !closed;
    closed = true;
    if (first) onClose();
    if (!agent || !known) { if (first) p.kill(); return; }
    // Dead, its exit not reported yet: its pid may already be someone else's.
    const dead = () => agent.exitCode !== undefined;
    const canClose = closeReturnsAtOnce();
    if ((signal !== 'SIGHUP' || !canClose) && !dead()) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* already gone */ } }
    if (!first) return;
    w._deferreds = [];
    // A write still under way fails when the console goes; unheard, that error would end the node.
    agent.inSocket.on('error', () => {});
    // A child that keeps printing would hold back the report of an exit that has happened: the output's end brings it.
    // (Ending the reader, not our end of its pipe: it would die of an EPIPE nobody catches.)
    const stopReading = () => { void agent._conoutSocketWorker._worker.terminate(); };
    const report = setInterval(() => { if (dead() && !agent.outSocket.pending) stopReading(); }, 250);
    p.onExit(() => { clearInterval(report); stopReading(); });
    if (canClose) agent._ptyNative.kill(agent._pty, agent._useConptyDll);
  };
}

/**
 * Exits this process right after it killed its PTYs, not waiting for them. On Windows process.exit can then hang for
 * good, while a thread of node-pty reports a death, so there the process ends itself outright, always with code 1.
 */
export function exitAfterKill(code: number): never {
  if (process.platform === 'win32') process.kill(process.pid, 'SIGKILL');
  process.exit(code);
}
