// The one way a note that something waits goes to Lysica (E-12, ADR-032, ADR-038): once she is between turns and the owner is not writing
// or speaking to her, so many in an hour and in a day at most, whoever has something to tell. Whether she took one, and whether her turn on
// it was cut off by an error, is read off her session's own log. When the last ones went in is on the hub's file (ADR-016), so a restart
// or a release begins no new count. It acts only between `serve` and `standby` (api/feature.ts): two hubs of a release never both tell her.
import { promptWords, type SessionInfo } from '@fleet/protocol';
import { noteRefusal, replacedSessions, typeNote, type Hub } from '../fleet/index.ts';
import { findLysica } from '../lysica/index.ts';

/** She must have been between turns for this long: right after an answer of hers the owner may be about to go on. */
const QUIET_MS = 15_000;
/** The owner is writing or speaking to her on a page for this long after it said so. It says so more often (web lysica/writing.ts). */
const WRITING_MS = 10_000;
/** What her computer refused, with nothing typed, is offered again this soon. */
const REFUSED_MS = 10_000;
/** The same note is typed so often at most, a minute after the first time and five after the second. */
export const TYPINGS = 3;
export const AGAIN_MS = (times: number): number => 60_000 * 5 ** (times - 1);

const HOUR_MS = 3_600_000, DAY_MS = 24 * HOUR_MS;
/** What a note tells of: outside events, or workers that stand still. */
export type NoteOf = 'events' | 'workers';
/**
 * So many notes that something waits go in within an hour and within a day, whatever they tell of: each is a turn over her whole conversation.
 * Of those at most half tell of outside events, or whoever sends many could keep her from hearing of the owner's own workers.
 */
export const NOTE_LIMITS = { hour: 12, day: 60 } as const;

/** How many went in lately, and which limit holds the next one back. */
export interface NoteRoom { hour: number; day: number; held: 'hour' | 'day' | null }

interface Sent { at: number; of: NoteOf }
const readSent = (v: unknown): Sent[] => {
  if (!Array.isArray(v) || !v.every((x) => Number.isSafeInteger(x?.at) && typeof x.of === 'string')) throw new Error('not when notes went in');
  return v as Sent[];
};

export class HerNotes {
  private serves = false;
  private readonly now: () => number;
  /** When a page last said that the owner writes or speaks to her. */
  private writing = -Infinity;
  /** The turn's end she rests after (her session, when it came into its state), and since when this hub has seen it. */
  private rest: { after: string; since: number } | null = null;
  private refusedAt = -Infinity;

  constructor(private readonly hub: Hub, o: { now?: () => number } = {}) { this.now = o.now ?? Date.now; }

  private get typed() { return this.hub.db.state('notes.typed', readSent); }

  /** This hub has the port. A page may have told the hub before this one that the owner writes: it has a moment to say so here. */
  serve(): void { this.writing = this.now(); this.serves = true; }
  standby(): void { this.serves = false; }
  serving(): boolean { return this.serves && !this.hub.handingOver; }

  /** The owner is writing or speaking to her on a page: their words go first. It holds back these notes alone, never an answer of theirs to a card. */
  ownerWrites(): void { this.writing = this.now(); }

  /** Whether `ms` went by since `at`. One in the future was written before the clock was set back: long ago. */
  past(at: number, ms: number): boolean { return Math.abs(this.now() - at) >= ms; }

  /** The session that is Lysica now, whatever it does. */
  her(): SessionInfo | null { return findLysica(this.hub.sessions.values(), undefined, replacedSessions(this.hub)); }

  /** Her session once she has been between turns for a while, else null. Counted by this hub's clock from when it first saw this rest of hers: her computer's clock may differ. */
  rested(): SessionInfo | null {
    const her = this.her();
    if (her?.state !== 'idle') { this.rest = null; return null; }
    const after = `${her.id} ${her.stateAt ?? ''}`;
    if (this.rest?.after !== after) this.rest = { after, since: this.now() };
    return this.past(this.rest.since, QUIET_MS) ? her : null;
  }

  /** How many went in within the hour and the day, and whether one more `of` this may. */
  room(of: NoteOf): NoteRoom {
    const now = this.now(), sent = this.sent(), hourly = sent.filter((x) => now - x.at < HOUR_MS);
    const full = (xs: readonly Sent[], most: number) => xs.length >= most || (of === 'events' && xs.filter((x) => x.of === of).length >= most / 2);
    return { hour: hourly.length, day: sent.length, held: full(sent, NOTE_LIMITS.day) ? 'day' : full(hourly, NOTE_LIMITS.hour) ? 'hour' : null };
  }

  /** Those of the last day. One in the future counts as gone by: it was written before the clock was set back. */
  private sent(): Sent[] { const now = this.now(); return (this.typed.get('lysica') ?? []).filter(({ at }) => at <= now && now - at < DAY_MS); }

  /** Whether a note of this may go in to her this moment. */
  free(her: SessionInfo, of: NoteOf): boolean {
    return this.past(this.writing, WRITING_MS) && this.past(this.refusedAt, REFUSED_MS) && this.room(of).held === null && noteRefusal(this.hub, her) === null;
  }

  /**
   * Types it, once: nothing is awaited between `free` and this. `again`: her computer refused it with nothing typed, so it counts as none
   * and may be offered again. Null: typed, or it may have been, or another hub serves by now and finds out for itself.
   */
  async type(her: SessionInfo, of: NoteOf, note: string, reason: string): Promise<{ again: string } | null> {
    const at = this.now();
    this.typed.set('lysica', [...this.sent(), { at, of }]); // first: a hub that dies meanwhile has counted it
    const typed = await typeNote(this.hub, her, note, reason);
    if (!this.serving()) return null;
    if (typed.how === 'no') {
      const sent = this.sent(), mine = sent.findLastIndex((x) => x.at === at && x.of === of);
      this.typed.set('lysica', sent.filter((_, k) => k !== mine));
      this.refusedAt = this.now();
      return { again: typed.error ?? '' };
    }
    this.rest = null; // her log is read once this turn of hers is over
    return null;
  }

  /**
   * What became of a note, by the session's log, now that she rests: she never took a prompt that holds every word of it (`unheard`; its
   * opening anyone can type); since then a turn only broke off, by an error (`failed`); or a turn ended, or she was interrupted, which was no accident (`heard`).
   * `finds`: words of it no other note has.
   */
  became(sessionId: string, note: string, finds: string): 'unheard' | 'failed' | 'heard' {
    const turns = this.hub.db.turnsSince(sessionId, finds);
    const at = turns.findLastIndex((t) => t.prompt !== null && promptWords(t.prompt).includes(promptWords(note)));
    if (at < 0) return 'unheard';
    const ends = turns.slice(at + 1).map((t) => t.kind);
    return ends.includes('hook.StopFailure') && !ends.includes('hook.Stop') ? 'failed' : 'heard';
  }
}
