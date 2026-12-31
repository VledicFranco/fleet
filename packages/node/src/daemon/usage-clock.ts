// Reads every account's usage by itself (ADR-047), through the same `/usage` reading the owner's «Check usage» asks for (account-book.ts `probe`): one
// account at a look, when its time has come (accounts/schedule.ts), so that between two of them the computer has its memory back and an update of the node
// finds a quiet moment. It leaves a session that already runs on an account alone: that one is not touched.
import type { AccountInfo } from '@fleet/protocol';
import { dueForCheck, MOST_WAIT_MS, stillToldToWait, type Checked } from '../accounts/index.ts';
import { ToldToWait } from './probe.ts';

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
  /** The reading failed, for the `times`th time in a row; told to wait is counted apart from any other failure. The first since this node started is a first one again: its log has no word of those before. */
  failed(id: string, error: string, times: number): Promise<unknown>;
  shuttingDown(): boolean;
  /** This computer has less memory left than the owner wants free (E-11): no claude is started for a figure then. */
  short(): boolean;
  /** What is remembered of the checks (`checks`) is another now. */
  changed(): void;
}

export class UsageClock {
  private readonly last = new Map<string, Checked>();
  /** Those that only the node before this one checked. */
  private readonly inherited = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private looking = false;

  /** `everyMs` 0: it never looks by itself. */
  constructor(private readonly host: UsageClockHost, private readonly everyMs: number) {}

  start(): void {
    if (this.everyMs > 0) this.timer = setInterval(() => void this.look(), Math.min(LOOK_MS, this.everyMs));
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  /** What the node before this one remembered of an account: a start asks nobody who was asked a moment ago, or was told to wait. */
  load(id: string, last: Checked): void { this.last.set(id, last); this.inherited.add(id); }
  /** All that is remembered, for the next start. */
  checks(): Record<string, Checked> { return Object.fromEntries(this.last); }

  /** The owner's own check counts as one: the next is a whole interval later. `login`: whom it was read as. */
  read(id: string, login: string | null): void { this.note(id, { failed: 0, login }); }
  /** And so does one of theirs that was told to wait: no other is made before that is over. */
  told(id: string, login: string | null, e: ToldToWait): void { this.note(id, { failed: 0, login, told: waitOf(e) }); }

  /** Why the account's usage page is asked by nobody now, in words; null: it may be. */
  waits(id: string): string | null { const a = this.host.accounts().find((x) => x.id === id); return a ? stillToldToWait(a, this.last.get(id), Date.now()) : null; }

  /** Whether a reading is about to say if this account has usage again: they are on, nothing holds them, and they work. */
  decides(id: string): boolean { return this.everyMs > 0 && !this.host.short() && (this.last.get(id)?.failed ?? 0) < GIVEN_UP && !this.waits(id); }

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
    const before = this.last.get(id), login = this.host.accounts().find((a) => a.id === id)?.email ?? null;
    try {
      await this.host.check(id);
      this.note(id, { failed: 0, login });
    } catch (e) {
      if (this.host.shuttingDown() || e instanceof Ended) return;
      const told = e instanceof ToldToWait ? waitOf(e) : undefined, failed = before && !before.told === !told ? before.failed + 1 : 1;
      await this.host.failed(id, e instanceof Error ? e.message : String(e), this.inherited.delete(id) ? 1 : failed).catch(() => undefined);
      this.note(id, { failed, login, ...(told && { told }) });
    }
  }

  private note(id: string, check: Omit<Checked, 'at'>): void {
    if (!this.host.accounts().some((x) => x.id === id)) return;
    this.last.set(id, { at: Date.now(), ...check });
    this.host.changed();
  }
}

/** Until when it is told to wait: with no time that Fleet can read, as long as it waits at most after any failure. */
const waitOf = (e: ToldToWait): NonNullable<Checked['told']> => ({ until: e.until ?? Date.now() + MOST_WAIT_MS, why: e.message });
