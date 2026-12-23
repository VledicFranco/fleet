// Tells Lysica that outside events wait (E-12, ADR-032): one note of Fleet's own (fleet/note.ts) for all that waits, once she is
// between turns and the owner is not writing or speaking to her, and no more until a newer event waits. An event never goes in, only
// its source (words.ts). What she was told is on the hub's file (ADR-016), by session: a restart, a release or a
// rollback goes on from it, and a session that takes her place is told once of all that waits. Whether she took a note, and whether her turn
// on it was cut off by an error, is read off her session's own log, so one that was lost is typed again, a few times at most.
// It acts only between `serve` and `standby` (api/feature.ts): two hubs of a release never both tell her.
import { promptWords, type SessionInfo } from '@fleet/protocol';
import { noteRefusal, replacedSessions, typeNote, type Hub } from '../fleet/index.ts';
import { findLysica } from '../lysica/index.ts';
import { upToWords, waitingNote } from './words.ts';

/** From the first event she was not told of: what comes in one burst is one note. */
const GATHER_MS = 30_000;
/** She must have been between turns for this long: right after an answer of hers the owner may be about to go on. */
const QUIET_MS = 15_000;
/** The owner is writing or speaking to her on a page for this long after it said so. It says so more often (web lysica/writing.ts). */
const WRITING_MS = 10_000;
/** What her computer refused, with nothing typed, is offered again this soon. */
const REFUSED_MS = 10_000;
/** The same note is typed so often at most, a minute after the first time and five after the second. */
const TYPINGS = 3;
const againMs = (times: number): number => 60_000 * 5 ** (times - 1);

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

export interface EventTellerOptions { now?: () => number; tickMs?: number }

export class EventTeller {
  private timer: NodeJS.Timeout | null = null;
  private readonly now: () => number;
  /** The look under way: two at once would type twice. */
  private under: Promise<void> | null = null;
  /** When a page last said that the owner writes or speaks to her. */
  private writing = -Infinity;
  /** The turn's end she rests after (her session, when it came into its state), and since when this hub has seen it. */
  private rest: { after: string; since: number } | null = null;
  private refusedAt = -Infinity;
  /** What the last try failed with, logged once for as long as it is the same. */
  private error: string | null = null;

  constructor(private readonly hub: Hub, private readonly o: EventTellerOptions = {}) { this.now = o.now ?? Date.now; }

  private get state() { return this.hub.db.state('events.told', readTold); }

  /** This hub has the port. A page may have told the hub before this one that the owner writes: it has a moment to say so here. */
  serve(): void {
    this.writing = this.now();
    this.timer ??= setInterval(() => void this.tick(), this.o.tickMs ?? 5_000).unref();
  }

  /** Another hub has the port, or this one stops: it tells nothing more, and writes nothing of a note still on its way. */
  standby(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** The owner is writing or speaking to her on a page: their words go first. It holds back these notes alone, never an answer of theirs to a card. */
  ownerWrites(): void { this.writing = this.now(); }

  /** Tells her if there is something to tell and nothing is in its way; done when her computer answered. Never throws. */
  tick(): Promise<void> {
    if (!this.serving()) return Promise.resolve();
    return this.under ??= this.look().catch((e) => console.error(`[fleet-hub] telling of outside events: ${said(e)}`)).finally(() => { this.under = null; });
  }

  private serving(): boolean { return this.timer !== null && !this.hub.handingOver; }

  /** Whether `ms` went by since `at`. One in the future was written before the clock was set back: long ago. */
  private past(at: number, ms: number): boolean { return Math.abs(this.now() - at) >= ms; }

  private async look(): Promise<void> {
    const { hub } = this;
    const her = findLysica(hub.sessions.values(), undefined, replacedSessions(hub));
    if (!this.rested(her)) return;
    const was = this.state.get('lysica');
    let told: Told = was?.session === her.id ? was : { session: her.id, upTo: 0 };
    if (told.typing) {
      const became = this.became(her.id, told.typing);
      if (became === 'heard') told = this.keep({ session: her.id, upTo: told.typing.upTo });
      else if (!this.mayRepeat(her, told, told.typing, became)) return;
    }
    // Something newer than an unsettled note told of is a note of its own, with its own typings.
    const newer = told.typing ? hub.db.outside.waitingAfter(told.typing.upTo) : null;
    const untold = newer ?? hub.db.outside.waitingAfter(told.upTo);
    if (!untold) return;
    const repeat = told.typing && !newer ? told.typing.times : 0;
    if (!repeat && !this.past(Date.parse(untold.since), GATHER_MS)) return;
    if (!this.past(this.writing, WRITING_MS) || !this.past(this.refusedAt, REFUSED_MS) || noteRefusal(hub, her) !== null) return;
    await this.tell(her, told, untold.newest, repeat + 1);
  }

  /** Whether a note she did not take, or whose turn broke off, may be typed again now, or a newer event waits anyway. */
  private mayRepeat(her: SessionInfo, told: Told, t: Typing, became: 'unheard' | 'failed'): boolean {
    const { outside } = this.hub.db;
    if (outside.waitingAfter(t.upTo)) return true;
    // Settled all the same, by her or the owner.
    if (!outside.waitingAfter(told.upTo)) { this.keep({ session: her.id, upTo: t.upTo }); return false; }
    if (!this.past(t.at, againMs(t.times))) return false;
    if (t.times < TYPINGS) return true;
    this.keep({ session: her.id, upTo: t.upTo });
    this.failed(her, `typed ${t.times} times: ${became === 'failed' ? 'her turn on it broke off' : 'nothing says she took it'}`, false);
    return false;
  }

  /** Nothing is awaited between the last look at what is in its way and the typing. Written first: a hub that dies meanwhile leaves the note behind, and the next one asks her log. */
  private async tell(her: SessionInfo, told: Told, upTo: number, times: number): Promise<void> {
    const { hub } = this;
    const note = waitingNote(new Map([...hub.db.outside.waiting()].map(([source, x]) => [source, x.waiting])), upTo);
    this.keep({ session: her.id, upTo: told.upTo, typing: { upTo, times, at: this.now(), note } });
    const typed = await typeNote(hub, her, note, 'outside events');
    if (!this.serving()) return; // the hub that serves now finds out for itself what became of it
    if (typed.how === 'no') {
      this.keep(told); // surely not typed
      this.refusedAt = this.now();
      return this.failed(her, typed.error ?? '', true);
    }
    this.rest = null; // her log is read once this turn of hers is over
    this.error = null;
  }

  /**
   * What became of a note, by her session's log, now that she rests: she never took a prompt that holds every word of it (`unheard`; its
   * opening anyone can type); since then a turn only broke off, by an error (`failed`); or a turn ended, or she was interrupted, which was no accident (`heard`).
   */
  private became(sessionId: string, { note, upTo }: Typing): 'unheard' | 'failed' | 'heard' {
    const turns = this.hub.db.turnsSince(sessionId, upToWords(upTo));
    const at = turns.findLastIndex((t) => t.prompt !== null && promptWords(t.prompt).includes(promptWords(note)));
    if (at < 0) return 'unheard';
    const ends = turns.slice(at + 1).map((t) => t.kind);
    return ends.includes('hook.StopFailure') && !ends.includes('hook.Stop') ? 'failed' : 'heard';
  }

  /** Whether she has been between turns for a while. Counted by this hub's clock from when it first saw this rest of hers: her computer's clock may differ. */
  private rested(her: SessionInfo | null): her is SessionInfo {
    if (her?.state !== 'idle') { this.rest = null; return false; }
    const after = `${her.id} ${her.stateAt ?? ''}`;
    if (this.rest?.after !== after) this.rest = { after, since: this.now() };
    return this.past(this.rest.since, QUIET_MS);
  }

  private keep(told: Told): Told { this.state.set('lysica', told); return told; }

  /** `again`: it was not typed, and will be tried again. */
  private failed(s: SessionInfo, error: string, again: boolean): void {
    if (again && error === this.error) return;
    this.error = error;
    this.hub.event({ kind: 'lysica.events.failed', actor: 'system', sessionId: s.id, nodeId: s.nodeId, data: { error, again } });
  }
}
