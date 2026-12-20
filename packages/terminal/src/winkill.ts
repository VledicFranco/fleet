// Ending a PTY's process on Windows, where node-pty's kill() throws when given a signal and, without one, ends the
// process within milliseconds (no time for Claude Code's SessionEnd hooks).
import os from 'node:os';
import type { IPty } from 'node-pty';

/** The part of node-pty's Windows internals used here (node-pty is pinned). */
interface WindowsPty {
  /** Runs fn now, or once the terminal is ready, after the resizes and writes queued before it. */
  _deferNoArgs(fn: () => void): void;
  _agent: {
    _useConpty: boolean;
    _useConptyDll: boolean;
    _pty: number;
    /** Set as soon as the process is dead, up to a second before node-pty reports the exit. */
    exitCode: number | undefined;
    inSocket: { on(event: 'error', cb: () => void): void };
    /** ClosePseudoConsole. A second call, or a resize, on a closed console is a use after free. */
    _ptyNative: { kill(pty: number, useConptyDll: boolean): void };
    /** The thread that reads the output: only node-pty's own kill() ends it. */
    _conoutSocketWorker: { dispose(): void };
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

/**
 * The `kill` of a Windows PTY. SIGHUP (the default) closes its console, which is what a closing terminal does there:
 * the processes in the console get a close event (SIGHUP in Node) one after another, the newest first, and Windows
 * ends one that is still running 5 s after its event. Any other signal ends the PTY's process at once and closes the
 * console too; so does SIGHUP where closing would block. `onClose` runs first: after it the caller must not write to
 * or resize the terminal.
 */
export function windowsKill(p: IPty, onClose: () => void): (signal?: string) => void {
  const w = p as unknown as WindowsPty;
  const agent = w._agent as WindowsPty['_agent'] | undefined;
  // Otherwise (Windows before 1903, or other internals after an upgrade) node-pty's own kill: no grace, but it ends.
  const canClose = !!agent?._useConpty && !!agent._ptyNative?.kill && !!agent.inSocket && !!w._deferNoArgs;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    onClose();
    if (!agent || !canClose) { p.kill(); return; }
    // A write still under way fails when the console goes; unheard, that error would end the node.
    agent.inSocket.on('error', () => {});
    p.onExit(() => agent._conoutSocketWorker?.dispose());
    w._deferNoArgs(() => agent._ptyNative.kill(agent._pty, agent._useConptyDll));
  };
  return (signal = 'SIGHUP') => {
    // Dead, its exit not reported yet: its pid may already be someone else's.
    if (agent?.exitCode !== undefined) return;
    if (signal !== 'SIGHUP' || !closeReturnsAtOnce()) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* already gone */ } }
    close();
  };
}
