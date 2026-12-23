// One hub or node process the keeper runs from a release (ADR-006), with the IPC channel between them. It covers the
// process's messages (checked against ToKeeper, one that cannot be read logged), a health question with a deadline,
// waiting for one message, and a stop that ends it. It runs in its own process group, so a Ctrl-C in the keeper's
// terminal reaches only the keeper, which stops it in order.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import type net from 'node:net';
import { DropLog, ToKeeper, type FromKeeper } from '@fleet/protocol';
import { childEnv, label, type HubHealth } from '../rules.ts';

export type Role = 'hub' | 'node';
export interface ChildExit { code: number | null; signal: NodeJS.Signals | null }
type Msg<T extends ToKeeper['t']> = Extract<ToKeeper, { t: T }>;

export function describeExit(e: ChildExit): string {
  return e.signal ? `killed by ${e.signal}` : `exit code ${e.code}`;
}

export class Child {
  readonly proc: ChildProcess;
  readonly exited: Promise<ChildExit>;
  exit: ChildExit | null = null;
  private nextId = 1;
  private readonly answers = new Map<number, (m: Msg<'health'>) => void>();
  private readonly listeners = new Set<(m: ToKeeper) => void>();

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
      const done = (e: ChildExit) => { if (settled) return; settled = true; this.exit = e; resolve(e); };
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

  /** Sends a message (and a socket); false if the process is gone, in which case the socket is destroyed. */
  send(m: FromKeeper, socket?: net.Socket): boolean {
    if (!this.alive || !this.proc.connected) { socket?.destroy(); return false; }
    try {
      this.proc.send(m, socket, (err) => { if (err) socket?.destroy(); });
      return true;
    } catch {
      socket?.destroy();
      return false;
    }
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

  /** Asks how it is. A process that does not answer within `timeoutMs` is not healthy. */
  health(timeoutMs = 5000): Promise<HubHealth> {
    if (!this.alive) return Promise.resolve({ ok: false, detail: 'it is not running' });
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.answers.delete(id); resolve({ ok: false, detail: `no answer within ${timeoutMs / 1000}s` }); }, timeoutMs);
      this.answers.set(id, (m) => { clearTimeout(timer); resolve({ ok: m.ok, detail: m.detail, nodes: m.nodes, restarting: m.restarting }); });
      if (!this.send({ t: 'health?', id })) { clearTimeout(timer); this.answers.delete(id); resolve({ ok: false, detail: 'it is not running' }); }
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
