// The one way a note that something waits goes to Lysica (E-12, ADR-032, ADR-038, ADR-041): once she is between turns and the owner is not writing
// or speaking to her, and of what she did not begin herself so many in an hour and in a day at most, whoever has something to tell. Whether she took one, and whether her turn on
// it was cut off by an error, is read off her session's own log. When the last ones went in is on the hub's file (ADR-016), so a restart
// or a release begins no new count. It acts only between `serve` and `standby` (api/feature.ts): two hubs of a release never both tell her.
import { promptWords, type SessionInfo } from '@fleet/protocol';
import { noteRefusal, replacedSessions, typeNote, type Hub } from '../fleet/index.ts';
import { findLysica } from '../lysica/index.ts';
import type { Db, LoggedTurn } from '../store/index.ts';
import { turnOn, type TurnOnNote } from './turn.ts';

/** She must have been between turns for this long: right after an answer of hers the owner may be about to go on. */
const QUIET_MS = 15_000;
/** The owner is writing or speaking to her on a page for this long after it said so. It says so more often (web lysica/writing.ts). */
const WRITING_MS = 10_000;
/** So long after the first thing she was not told of: what comes in one burst is one note. */
export const GATHER_MS = 30_000;
/** What her computer refused, with nothing typed, is offered again this soon. */
const REFUSED_MS = 10_000;
/** The same note is typed so often at most, a minute after the first time and five after the second. */
export const TYPINGS = 3;
export const AGAIN_MS = (times: number): number => 60_000 * 5 ** (times - 1);

const HOUR_MS = 3_600_000, DAY_MS = 24 * HOUR_MS;
/** What a note tells of: outside events, workers that stand still, or tasks she started that ended. */
export type NoteOf = 'events' | 'workers' | 'tasks';
/**
 * So many notes that something waits go in within an hour and within a day, on events and on workers together: each is a turn over her whole conversation.
 * Of those at most half tell of outside events, or whoever sends many could keep her from hearing of the owner's own workers. Notes that her tasks ended
 * are not among them, and hold none of these back: she files so many tasks a day at most (rules/ TASK_LIMITS), and a note is made for one that ended, typed `TYPINGS` times
 * where it does not go in (tasks/told.ts).
 */
export const NOTE_LIMITS = { hour: 12, day: 60 } as const;

/** How many went in lately, and which limit holds the next one back. */
export interface NoteRoom { hour: number; day: number; held: 'hour' | 'day' | null }

type Limited = Exclude<NoteOf, 'tasks'>;
const limited = (of: NoteOf): of is Limited => of !== 'tasks';
interface Sent { at: number; of: Limited }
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
    if (her?.state !== 'idle' || this.hub.hasPendingResume(her.id)) { this.rest = null; return null; } // what has her go on with her last turn is on its way
    const after = `${her.id} ${her.stateAt ?? ''}`;
    if (this.rest?.after !== after) this.rest = { after, since: this.now() };
    return this.past(this.rest.since, QUIET_MS) ? her : null;
  }

  /** How many went in within the hour and the day, and whether one more `of` this may. */
  room(of: Limited): NoteRoom {
    const now = this.now(), sent = this.sent(), hourly = sent.filter((x) => now - x.at < HOUR_MS);
    const full = (xs: readonly Sent[], most: number) => xs.length >= most || (of === 'events' && xs.filter((x) => x.of === of).length >= most / 2);
    return { hour: hourly.length, day: sent.length, held: full(sent, NOTE_LIMITS.day) ? 'day' : full(hourly, NOTE_LIMITS.hour) ? 'hour' : null };
  }

  /** Those of the last day. One in the future counts as gone by: it was written before the clock was set back. */
  private sent(): Sent[] { const now = this.now(); return (this.typed.get('lysica') ?? []).filter(({ at }) => at <= now && now - at < DAY_MS); }

  /** Whether a note of this may go in to her this moment. */
  free(her: SessionInfo, of: NoteOf): boolean {
    return this.past(this.writing, WRITING_MS) && this.past(this.refusedAt, REFUSED_MS) && (!limited(of) || this.room(of).held === null) && noteRefusal(this.hub, her) === null;
  }

  /**
   * Types it, once: nothing is awaited between `free` and this. `again`: her computer refused it with nothing typed, so it counts as none
   * and may be offered again. Null: typed, or it may have been, or another hub serves by now and finds out for itself.
   */
  async type(her: SessionInfo, of: NoteOf, note: string, reason: string): Promise<{ again: string } | null> {
    const at = this.now();
    if (limited(of)) this.typed.set('lysica', [...this.sent(), { at, of }]); // first: a hub that dies meanwhile has counted it
    const typed = await typeNote(this.hub, her, note, reason);
    if (!this.serving()) return null;
    if (typed.how === 'no') {
      const sent = this.sent(), mine = sent.findLastIndex((x) => x.at === at && x.of === of);
      if (mine >= 0) this.typed.set('lysica', sent.filter((_, k) => k !== mine));
      this.refusedAt = this.now();
      return { again: typed.error ?? '' };
    }
    this.rest = null; // her log is read once this turn of hers is over
    return null;
  }

  /** The session's turns since it took this note, the prompt that holds every word of it first (its opening anyone can type); empty: it never did. `finds`: words of it no other note has. */
  private since(sessionId: string, note: string, finds: string): LoggedTurn[] {
    const turns = this.hub.db.turnsSince(sessionId, finds);
    const at = turns.findLastIndex((t) => t.prompt !== null && promptWords(t.prompt).includes(promptWords(note)));
    return at < 0 ? [] : turns.slice(at);
  }

  /** The event in which the session took this note, or null: it did not, as far as its log goes. Her turn on it may go on. */
  took(sessionId: string, note: string, finds: string): number | null { return this.since(sessionId, note, finds)[0]?.id ?? null; }

  /**
   * What became of a note, by the session's log, now that she rests: she never took it (`unheard`); her turn on it only broke off, by an error, with its claude, or by
   * another session that is her now (`failed`); or it ended, or she was interrupted, which was no accident (`heard`). What a restart of her computer cut is cuts/'s to have go on.
   */
  became(sessionId: string, note: string, finds: string): 'unheard' | 'failed' | 'heard' {
    const log = this.since(sessionId, note, finds);
    if (!log.length) return 'unheard';
    const { ended, broke } = turnOn(log);
    return !ended && (broke || this.her()?.id !== sessionId) ? 'failed' : 'heard';
  }
}

/** So far behind a note her words on it are looked for: this many events of her turns. */
const ANSWER_WITHIN = 50;
/** What she said first in words to the note she took in this event, before anything else that she may have answered. Null: nothing yet, or that event is no prompt (any more). */
export function answerTo(db: Db, event: number): TurnOnNote['said'] {
  const took = db.event(event);
  return took?.kind === 'hook.UserPromptSubmit' && took.sessionId ? turnOn(db.turnsFrom(took.sessionId, event, ANSWER_WITHIN)).said : null;
}
