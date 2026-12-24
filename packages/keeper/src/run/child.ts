// One hub or node process the keeper runs from a release (ADR-006), with the IPC channel between them. It covers the
// process's messages (checked against ToKeeper, one that cannot be read logged), a health question with a deadline,
// waiting for one message, a stop that ends it, and the connections given to it: one it had not taken when it ended is
// closed. It runs in its own process group, so a Ctrl-C in the keeper's terminal reaches only the keeper, which stops
// it in order.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import type net from 'node:net';
import { DropLog, ToKeeper, type FromKeeper } from '@fleet/protocol';
import { childEnv, label, type HubHealth } from '../rules.ts';

export type Role = 'hub' | 'node';
export interface ChildExit { code: number | null; signal: NodeJS.Signals | null }
/** How long a process may take to answer the keeper. */
export const ANSWER_MS = 5000;
type Msg<T extends ToKeeper['t']> = Extract<ToKeeper, { t: T }>;

export function describeExit(e: ChildExit): string {
  return e.signal ? `killed by ${e.signal}` : `exit code ${e.code}`;
}

/**
 * Closes the connection that was on its way to `proc`, which has ended. Node sends one at a time and holds the keeper's
 * copy open until the process says it took it (closed sooner, macOS may end the connection under it). A process that
 * ended first never says so, and Node then keeps the copy, and so the connection, open for good. No public API reaches
 * it: the socket has given it up, and `disconnect()` waits for the same answer. So this does what Node does with the
 * answer (closePendingHandle in its lib/internal/child_process.js, 24.24 and 26). A Node that keeps it elsewhere turns
 * the two tests «connections given to …» in run.test.ts red.
 */
function closeOnItsWay(proc: ChildProcess): void {
  const p = proc as unknown as { _pendingMessage?: { handle?: { close?(): void } } | null };
  if (!p._pendingMessage) return;
  p._pendingMessage.handle?.close?.();
  p._pendingMessage = null;
}

export class Child {
  readonly proc: ChildProcess;
  readonly exited: Promise<ChildExit>;
  exit: ChildExit | null = null;
  private nextId = 1;
  private readonly answers = new Map<number, (m: Msg<'health'>) => void>();
  private readonly listeners = new Set<(m: ToKeeper) => void>();
  /** Connections Node has not sent yet: each waits until the process has taken the one before. */
  private readonly unsent = new Set<net.Socket>();

  constructor(readonly role: Role, readonly release: string | null, root: string, env: NodeJS.ProcessEnv, log: (line: string) => void) {
    const bin = path.join(root, 'packages', role, 'bin', `fleet-${role}.mjs`);
    this.proc = spawn(process.execPath, [bin], {
      cwd: process.cwd(),
      env: childEnv(env, release, root),
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      detached: process.platform !== 'win32',
    });
    this.exited = new Promise((resolve) => {
      let settled = false;
      const done = (e: ChildExit) => { if (settled) return; settled = true; this.exit = e; this.closeUntaken(); resolve(e); };
      this.proc.once('exit', (code, signal) => done({ code, signal }));
      this.proc.once('error', () => done({ code: -1, signal: null }));
    });
    const dropped = new DropLog(log);
    this.proc.on('message', (raw) => {
      const p = ToKeeper.safeParse(raw);
      if (!p.success) { dropped.unread(`the ${role}`, raw, p.error); return; }
      const m = p.data;
      if (m.t === 'health') { this.answers.get(m.id)?.(m); this.answers.delete(m.id); return; }
      for (const fn of this.listeners) fn(m);
    });
  }

  get alive(): boolean { return this.exit === null; }
  /** Alive with its channel open: a socket sent now reaches it. */
  get reachable(): boolean { return this.alive && this.proc.connected; }
  get name(): string { return `${this.role} ${label(this.release)} (pid ${this.proc.pid ?? '?'})`; }

  onMessage(fn: (m: ToKeeper) => void): void { this.listeners.add(fn); }

  /**
   * Sends a message (and a socket); false if the process is gone, in which case the socket is destroyed. True does not say
   * the process took the socket: one it had not taken when it ended is closed then.
   */
  send(m: FromKeeper, socket?: net.Socket): boolean {
    if (!this.alive || !this.proc.connected) { socket?.destroy(); return false; }
    if (socket) this.unsent.add(socket);
    const sent = (err: Error | null) => { if (!socket) return; this.unsent.delete(socket); if (err) socket.destroy(); };
    try {
      this.proc.send(m, socket, sent);
      return true;
    } catch (e) {
      sent(e as Error);
      return false;
    }
  }

  /** The process has ended: whoever opened a connection it never took hears so now, and can ask again. */
  private closeUntaken(): void {
    closeOnItsWay(this.proc);
    for (const socket of this.unsent) socket.destroy();
    this.unsent.clear();
  }

  /** The first message of kind `t`. Rejects if the process exits first or `timeoutMs` passes. */
  waitFor<T extends ToKeeper['t']>(t: T, timeoutMs: number): Promise<Msg<T>> {
    return new Promise((resolve, reject) => {
      const fn = (m: ToKeeper) => { if (m.t === t) { clear(); resolve(m as Msg<T>); } };
      const timer = setTimeout(() => { clear(); reject(new Error(`the ${this.role} did not say '${t}' within ${timeoutMs / 1000}s`)); }, timeoutMs);
      const clear = () => { clearTimeout(timer); this.listeners.delete(fn); };
      this.listeners.add(fn);
      void this.exited.then((e) => { if (this.listeners.has(fn)) { clear(); reject(new Error(`the ${this.role} exited (${describeExit(e)}) before it said '${t}'`)); } });
    });
  }

  /** Asks how it is. A process that does not answer within `timeoutMs`, or ends before it does, is not healthy. */
  health(timeoutMs = ANSWER_MS): Promise<HubHealth> {
    if (!this.alive) return Promise.resolve({ ok: false, detail: 'it is not running' });
    const id = this.nextId++;
    return new Promise((resolve) => {
      const heard = (h: HubHealth) => { clearTimeout(timer); this.answers.delete(id); resolve(h); };
      const timer = setTimeout(() => heard({ ok: false, detail: `no answer within ${timeoutMs / 1000}s` }), timeoutMs);
      this.answers.set(id, (m) => heard({ ok: m.ok, detail: m.detail, nodes: m.nodes, restarting: m.restarting }));
      void this.exited.then(() => heard({ ok: false, detail: 'it ended before it answered' }));
      if (!this.send({ t: 'health?', id })) heard({ ok: false, detail: 'it is not running' });
    });
  }

  /** SIGTERM (it stops gracefully), then SIGKILL of its process group after `graceMs`. Resolves once it has exited. */
  async stop(graceMs = 25_000): Promise<ChildExit> {
    if (!this.alive) return this.exit!;
    this.signal('SIGTERM');
    const t = setTimeout(() => this.signal('SIGKILL'), graceMs);
    const e = await this.exited;
    clearTimeout(t);
    return e;
  }

  /**
   * No more waiting (a second Ctrl-C): a second SIGTERM, which the hub and the node take as "now" (the node then kills
   * its sessions' process groups, which are not in its own), then SIGKILL of its group after `graceMs`.
   */
  async kill(graceMs = 3000): Promise<void> {
    if (!this.alive) return;
    this.signal('SIGTERM');
    const t = setTimeout(() => this.signal('SIGKILL'), graceMs);
    await this.exited;
    clearTimeout(t);
  }

  /** Signals the process (and its group, which it leads, on a SIGKILL). */
  signal(sig: NodeJS.Signals): void {
    const pid = this.proc.pid;
    if (!pid || !this.alive) return;
    if (sig === 'SIGKILL' && process.platform !== 'win32') { try { process.kill(-pid, sig); return; } catch { /* not a group */ } }
    try { this.proc.kill(sig); } catch { /* gone */ }
  }
}
