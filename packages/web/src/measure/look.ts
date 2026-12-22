// When a page of Fleet's is looked at (H-12, AC-1), pure: while it is visible, for three minutes after the owner last
// touched it. The clock and what happens are handed in.
import type { Looked } from '@fleet/protocol';

export const TOUCHED_MS = 3 * 60_000;

export class Look {
  /** Since when it is looked at and not told yet; null: it is not. */
  private from: number | null = null;
  private until = 0;

  constructor(private readonly tell: (l: Looked) => void, private page: string, private visible: boolean) {}

  /** The owner's hand on it: a key, a pointer, a wheel. */
  touch(now: number): void {
    if (now >= this.until) this.settle(now);
    this.until = now + TOUCHED_MS;
    if (this.visible) this.from ??= now;
  }

  show(visible: boolean, now: number): void {
    this.settle(now);
    this.visible = visible;
    this.from = visible && now < this.until ? now : null;
  }

  /** Another of Fleet's pages is on show. */
  turn(page: string, now: number): void {
    this.settle(now);
    this.page = page;
  }

  /** Tells what was looked at until now. A computer that slept meanwhile was looked at no longer than its last touch says. */
  settle(now: number): void {
    if (this.from === null) return;
    const from = this.from, to = Math.min(now, this.until);
    this.from = now < this.until ? now : null;
    if (to > from) this.tell({ page: this.page, from, to });
  }
}
