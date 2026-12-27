// Reads every account's usage by itself (ADR-043), through the same `/usage` reading the owner's «Check usage» asks for (account-book.ts `probe`): one
// account at a time, when its time has come (accounts/schedule.ts). It leaves a session that already runs on an account alone: that one is not touched.
import type { AccountInfo } from '@fleet/protocol';
import { dueForCheck, type Checked } from '../accounts/index.ts';

/** How often it is looked whether an account's time has come. */
const LOOK_MS = 15_000;

export interface UsageClockHost {
  accounts(): AccountInfo[];
  /** A login is open there, or a hidden session of Fleet's own runs (one that would not end, too): not a second one beside it. */
  occupied(id: string): boolean;
  check(id: string): Promise<unknown>;
  /** The reading failed, for the `times`th time in a row. */
  failed(id: string, error: string, times: number): Promise<unknown>;
  shuttingDown(): boolean;
}

export class UsageClock {
  private readonly last = new Map<string, Checked>();
  private timer: NodeJS.Timeout | null = null;
  private looking = false;

  /** `everyMs` 0: it never looks by itself. */
  constructor(private readonly host: UsageClockHost, private readonly everyMs: number) {}

  start(): void {
    if (this.everyMs > 0) this.timer = setInterval(() => void this.look(), Math.min(LOOK_MS, this.everyMs));
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  /** The owner's own check counts as one: the next is a whole interval later. */
  read(id: string): void { this.note(id, 0); }

  /** Reads those whose time has come, one after another. Never rejects; a look while one is under way does nothing. */
  async look(now = Date.now()): Promise<void> {
    if (this.looking || this.everyMs <= 0) return;
    this.looking = true;
    try {
      const all = this.host.accounts();
      // Logged in again, it is read at once: what failed before that says nothing.
      for (const id of this.last.keys()) if (!all.some((a) => a.id === id && a.status !== 'needs-login')) this.last.delete(id);
      for (const id of dueForCheck(all, this.last, this.everyMs, now)) {
        if (this.host.shuttingDown()) return;
        // It may have been removed, or have a login open, since the one before it was read.
        if (this.host.occupied(id) || !this.host.accounts().some((a) => a.id === id)) continue;
        await this.one(id);
      }
    } finally { this.looking = false; }
  }

  private async one(id: string): Promise<void> {
    // Whom it was read as: a failure asks who is logged in there, and somebody else is read at once.
    const failed = (this.last.get(id)?.failed ?? 0) + 1, login = this.host.accounts().find((a) => a.id === id)?.email ?? null;
    try {
      await this.host.check(id);
      this.note(id, 0, login);
    } catch (e) {
      if (this.host.shuttingDown()) return;
      await this.host.failed(id, e instanceof Error ? e.message : String(e), failed).catch(() => undefined);
      this.note(id, failed, login);
    }
  }

  private note(id: string, failed: number, login?: string | null): void {
    const a = this.host.accounts().find((x) => x.id === id);
    if (a) this.last.set(id, { at: Date.now(), failed, login: login === undefined ? a.email ?? null : login });
  }
}
