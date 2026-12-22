// What was looked at and the hub has not taken yet (H-12, AC-4): kept in the browser until it has, so a page that cannot reach
// the hub goes on counting, and one that was closed is told of by the next that opens. Each page has a list of its own; what two
// of them send twice the hub counts once.
import type { Looked } from '@fleet/protocol';
import { ApiError, measureApi } from '../data/index.ts';

const KEYS = 'fleet.looked.';
/** One report; more go one after another. */
const AT_ONCE = 500;
/** Stretches that touch are one, up to this long, the longest the hub takes. */
const JOINED_MS = 3_600_000;

/** As the hub reads it (LookReport): one that it would not take is left out here, as it would take all beside it along. */
const reads = (l: Partial<Looked> | null): l is Looked => typeof l?.page === 'string' && /^[a-z]{1,20}$/.test(l.page)
  && Number.isSafeInteger(l.from) && Number.isSafeInteger(l.to) && l.from! >= 0 && l.to! > l.from! && l.to! - l.from! <= JOINED_MS;
const kept = (key: string): Looked[] => {
  try { const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]'); return Array.isArray(v) ? v.filter(reads) : []; } catch { return []; }
};

export class Unsent {
  private readonly key = `${KEYS}${Math.random().toString(36).slice(2)}`;
  private list: readonly Looked[] = [];
  private sending = false;

  /** Takes over what other pages left. One that is still open has its own in memory, and sends it too. */
  constructor() {
    try {
      const left = Object.keys(localStorage).filter((k) => k.startsWith(KEYS));
      this.keep(left.flatMap(kept));
      for (const k of left) localStorage.removeItem(k);
    } catch { /* private mode: in memory alone */ }
  }

  add(l: Looked): void {
    const last = this.list.at(-1);
    const joins = last && last.page === l.page && last.to === l.from && l.to - last.from <= JOINED_MS;
    this.keep(joins ? [...this.list.slice(0, -1), { ...last, to: l.to }] : [...this.list, l]);
  }

  /** Sends all of it, or stops at the first that does not arrive: the next call tries again. Never rejects. */
  async send(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.list.length) {
        const some = this.list.slice(0, AT_ONCE);
        // What the hub cannot read it never will. Any other refusal can pass: a hub from before this has no such route.
        try { await measureApi.report(some); } catch (e) { if (!(e instanceof ApiError && e.status === 400)) return; }
        this.keep(this.list.filter((l) => !some.includes(l)));
      }
    } finally { this.sending = false; }
  }

  private keep(list: readonly Looked[]): void {
    this.list = list;
    try { if (list.length) localStorage.setItem(this.key, JSON.stringify(list)); else localStorage.removeItem(this.key); } catch { /* private mode, or full */ }
  }
}
