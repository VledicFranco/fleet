// Tells Lysica that outside events wait (E-12, ADR-032): one note of Fleet's own (fleet/note.ts) for all that waits, by the queue and under
// the limit every such note shares (notes/), and no more until a newer event waits. An event never goes in, only
// its source (words.ts). What she was told is on the hub's file (ADR-016), by session: a restart, a release or a
// rollback goes on from it, and a session that takes her place is told once of all that waits. Whether she took a note, and whether her turn
// on it was cut off by an error, is read off her session's own log, so one that was lost is typed again, a few times at most.
// It acts only between `serve` and `standby` (api/feature.ts): two hubs of a release never both tell her.
import type { SessionInfo } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import { AGAIN_MS, HerNotes, TYPINGS } from '../notes/index.ts';
import { upToWords, waitingNote } from './words.ts';

/** From the first event she was not told of: what comes in one burst is one note. */
const GATHER_MS = 30_000;

/** A note on its way, or in her conversation with its turn not over: it told of the events up to `upTo`. `times`, `at`: how often it was typed, and when last. */
interface Typing { upTo: number; times: number; at: number; note: string }
/** This session was told of every event up to `upTo`. */
interface Told { session: string; upTo: number; typing?: Typing }
const whole = Number.isSafeInteger;
function readTold(v: unknown): Told {
  const { session, upTo, typing: t } = v as Told;
  if (typeof session !== 'string' || !whole(upTo) || (t !== undefined && !(whole(t.upTo) && whole(t.times) && whole(t.at) && typeof t.note === 'string'))) throw new Error('not what she was told');
  return { session, upTo, ...(t ? { typing: { upTo: t.upTo, times: t.times, at: t.at, note: t.note } } : {}) };
}
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `notes`: the queue it shares with whoever else tells her that something waits; without it one of its own. */
export interface EventTellerOptions { now?: () => number; tickMs?: number; notes?: HerNotes }

export class EventTeller {
  private timer: NodeJS.Timeout | null = null;
  private readonly now: () => number;
  private readonly notes: HerNotes;
  /** The look under way: two at once would type twice. */
  private under: Promise<void> | null = null;
  /** What the last try failed with, logged once for as long as it is the same. */
  private error: string | null = null;

  constructor(private readonly hub: Hub, private readonly o: EventTellerOptions = {}) {
    this.now = o.now ?? Date.now;
    this.notes = o.notes ?? new HerNotes(hub, { now: this.now });
  }

  private get state() { return this.hub.db.state('events.told', readTold); }

  /** This hub has the port. */
  serve(): void {
    this.notes.serve();
    this.timer ??= setInterval(() => void this.tick(), this.o.tickMs ?? 5_000).unref();
  }

  /** Another hub has the port, or this one stops: it tells nothing more, and writes nothing of a note still on its way. */
  standby(): void {
    this.notes.standby();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** The owner is writing or speaking to her on a page: their words go first. */
  ownerWrites(): void { this.notes.ownerWrites(); }

  /** Tells her if there is something to tell and nothing is in its way; done when her computer answered. Never throws. */
  tick(): Promise<void> {
    if (!this.serving()) return Promise.resolve();
    return this.under ??= this.look().catch((e) => console.error(`[fleet-hub] telling of outside events: ${said(e)}`)).finally(() => { this.under = null; });
  }

  private serving(): boolean { return this.timer !== null && this.notes.serving(); }

  private async look(): Promise<void> {
    const { hub, notes } = this;
    const her = notes.rested();
    if (!her) return;
    const was = this.state.get('lysica');
    let told: Told = was?.session === her.id ? was : { session: her.id, upTo: 0 };
    if (told.typing) {
      const became = notes.became(her.id, told.typing.note, upToWords(told.typing.upTo));
      if (became === 'heard') told = this.keep({ session: her.id, upTo: told.typing.upTo });
      else if (!this.mayRepeat(her, told, told.typing, became)) return;
    }
    // Something newer than an unsettled note told of is a note of its own, with its own typings.
    const newer = told.typing ? hub.db.outside.waitingAfter(told.typing.upTo) : null;
    const untold = newer ?? hub.db.outside.waitingAfter(told.upTo);
    if (!untold) return;
    const repeat = told.typing && !newer ? told.typing.times : 0;
    if (!repeat && !notes.past(Date.parse(untold.since), GATHER_MS)) return;
    if (!notes.free(her, 'events')) return;
    await this.tell(her, told, untold.newest, repeat + 1);
  }

  /** Whether a note she did not take, or whose turn broke off, may be typed again now, or a newer event waits anyway. */
  private mayRepeat(her: SessionInfo, told: Told, t: Typing, became: 'unheard' | 'failed'): boolean {
    const { outside } = this.hub.db;
    if (outside.waitingAfter(t.upTo)) return true;
    // Settled all the same, by her or the owner.
    if (!outside.waitingAfter(told.upTo)) { this.keep({ session: her.id, upTo: t.upTo }); return false; }
    if (!this.notes.past(t.at, AGAIN_MS(t.times))) return false;
    if (t.times < TYPINGS) return true;
    this.keep({ session: her.id, upTo: t.upTo });
    this.failed(her, `typed ${t.times} times: ${became === 'failed' ? 'her turn on it broke off' : 'nothing says she took it'}`, false);
    return false;
  }

  /** Nothing is awaited between the last look at what is in its way and the typing. Written first: a hub that dies meanwhile leaves the note behind, and the next one asks her log. */
  private async tell(her: SessionInfo, told: Told, upTo: number, times: number): Promise<void> {
    const note = waitingNote(new Map([...this.hub.db.outside.waiting()].map(([source, x]) => [source, x.waiting])), upTo);
    this.keep({ session: her.id, upTo: told.upTo, typing: { upTo, times, at: this.now(), note } });
    const refused = await this.notes.type(her, 'events', note, 'outside events');
    if (!this.serving()) return; // the hub that serves now finds out for itself what became of it
    if (refused) {
      this.keep(told); // surely not typed
      return this.failed(her, refused.again, true);
    }
    this.error = null;
  }

  private keep(told: Told): Told { this.state.set('lysica', told); return told; }

  /** `again`: it was not typed, and will be tried again. */
  private failed(s: SessionInfo, error: string, again: boolean): void {
    if (again && error === this.error) return;
    this.error = error;
    this.hub.event({ kind: 'lysica.events.failed', actor: 'system', sessionId: s.id, nodeId: s.nodeId, data: { error, again } });
  }
}
