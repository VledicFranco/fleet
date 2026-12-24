// A feature: one ability of the hub behind one shape (ADR-017): its routes, and what it does as the hub's life goes on.
// features.ts lists them all; the server registers their routes and main.ts runs them.
import type { Answered } from '../observe/index.ts';
import type { Router } from './router.ts';

export interface Feature {
  readonly name: string;
  routes?(r: Router): void;
  /** The hub is up, perhaps only on trial beside the one that serves (ADR-006). */
  start?(): void;
  /**
   * This hub holds the port. What must never run twice (a poller, a socket on an account) runs between `serve` and
   * `standby`; a rollback calls `serve` again.
   */
  serve?(): void;
  /** Another hub holds the port, or this one is stopping: `fatal`, by an error. */
  standby?(fatal: boolean): void;
  /** The hub is stopping. Called once, after `standby` if it served. */
  stop?(): void;
  /** Last, once the server is closed. */
  close?(): void | Promise<void>;
  /** An answer of the API's that is an error has ended, whichever feature's it was (O-4), or what is done once ended with one (Ctx.countOnce). One that throws is logged, and the others are told. */
  answered?(a: Answered): void;
}

/** Runs every feature through the hub's life, in order, stopping in reverse; one that fails is logged and holds up no other. */
export class Features {
  private serving = false;

  constructor(readonly list: readonly Feature[], private readonly log: (line: string) => void = (l) => console.error(`[fleet-hub] ${l}`)) {}

  start(): void { for (const f of this.list) this.safely(f, 'start', () => f.start?.()); }

  serve(): void {
    if (this.serving) return;
    this.serving = true;
    for (const f of this.list) this.safely(f, 'serve', () => f.serve?.());
  }

  standby(fatal = false): void {
    if (!this.serving) return;
    this.serving = false;
    for (const f of [...this.list].reverse()) this.safely(f, 'stand by', () => f.standby?.(fatal));
  }

  stop(fatal = false): void {
    this.standby(fatal);
    for (const f of [...this.list].reverse()) this.safely(f, 'stop', () => f.stop?.());
  }

  /** Closes everything, waiting at most `ms` for what closes slowly. */
  async close(ms: number): Promise<void> {
    const closing = [...this.list].reverse().map(async (f) => { try { await f.close?.(); } catch (e) { this.failed(f, 'close', e); } });
    await Promise.race([Promise.all(closing), new Promise((r) => setTimeout(r, ms).unref())]);
  }

  private safely(f: Feature, what: string, run: () => void): void { try { run(); } catch (e) { this.failed(f, what, e); } }
  private failed(f: Feature, what: string, e: unknown): void { this.log(`${f.name} could not ${what}: ${e instanceof Error ? e.message : e}`); }
}
