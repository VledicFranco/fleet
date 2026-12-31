// Reads every account's usage by itself (ADR-047), through the same `/usage` reading the owner's «Check usage» asks for (account-book.ts `probe`): one
// account at a look, when its time has come (accounts/schedule.ts), so that between two of them the computer has its memory back and an update of the node
// finds a quiet moment. It leaves a session that already runs on an account alone: that one is not touched.
import type { AccountInfo } from '@fleet/protocol';
import { dueForCheck, type Checked } from '../accounts/index.ts';

/** How often it is looked whether an account's time has come. A look reads one at most. */
const LOOK_MS = 15_000;
/** From so many failures in a row on, a reading is no longer waited for to say whether an account is back (`decides`): one alone is a network that is not there yet, as after a sleep. */
const GIVEN_UP = 2;

/** A check that Fleet ended itself, for something of the owner's that goes first: no failure, and its account's time is still now. */
export class Ended extends Error {}

export interface UsageClockHost {
  accounts(): AccountInfo[];
  /** Not now: a login is open there, or a hidden session of Fleet's own runs on this computer. */
  occupied(id: string): boolean;
  check(id: string): Promise<unknown>;
  /** The reading failed, for the `times`th time in a row. */
  failed(id: string, error: string, times: number): Promise<unknown>;
  shuttingDown(): boolean;
  /** This computer has less memory left than the owner wants free (E-11): no claude is started for a figure then. */
  short(): boolean;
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

  /** The owner's own check counts as one: the next is a whole interval later. `login`: whom it was read as. */
  read(id: string, login: string | null): void { this.note(id, 0, login); }

  /** Whether a reading is about to say if this account has usage again: they are on, nothing holds them, and they work. */
  decides(id: string): boolean { return this.everyMs > 0 && !this.host.short() && (this.last.get(id)?.failed ?? 0) < GIVEN_UP; }

  /** Reads the one that has waited longest of those whose time has come. Never rejects; a look while one is under way does nothing. */
  async look(now = Date.now()): Promise<void> {
    if (this.looking || this.everyMs <= 0 || this.host.shuttingDown() || this.host.short()) return;
    this.looking = true;
    try {
      const all = this.host.accounts();
      // Logged in again, it is read at once: what failed before that says nothing.
      for (const id of this.last.keys()) if (!all.some((a) => a.id === id && a.status !== 'needs-login')) this.last.delete(id);
      const id = dueForCheck(all, this.last, this.everyMs, now).find((x) => !this.host.occupied(x));
      if (id) await this.one(id);
    } finally { this.looking = false; }
  }

  private async one(id: string): Promise<void> {
    // Whom it was read as: a failure asks who is logged in there, and somebody else is read at once.
    const failed = (this.last.get(id)?.failed ?? 0) + 1, login = this.host.accounts().find((a) => a.id === id)?.email ?? null;
    try {
      await this.host.check(id);
      this.note(id, 0, login);
    } catch (e) {
      if (this.host.shuttingDown() || e instanceof Ended) return;
      await this.host.failed(id, e instanceof Error ? e.message : String(e), failed).catch(() => undefined);
      this.note(id, failed, login);
    }
  }

  private note(id: string, failed: number, login: string | null): void {
    if (this.host.accounts().some((x) => x.id === id)) this.last.set(id, { at: Date.now(), failed, login });
  }
}
