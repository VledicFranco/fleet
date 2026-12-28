// What of the supervisor's (Lysica's) may be typed into a session now (A-23, ADR-029): the table of @fleet/protocol's hers.ts read with the screen as it is,
// and what only the node can tell: which question stands there, whether the words in its prompt box are hers (F12), whether keys of hers answered this setup
// screen a moment ago, and whether what was last typed there, by anyone, had time to show. Her keys go in one call at a time, each judged once the one before it shows, in the same step as they are written: two sent
// together would else both be judged by the screen before the first. Told by what it needs of its session (HersSession).
import { KEYS, supervisorKeysRefusal, supervisorPromptRefusal, supervisorWordsRefusal, type Asked, type SessionInfo, type Showing } from '@fleet/protocol';
import { BOX_DRAWING, BOX_HAS_WORDS, BOX_NOT_DRAWN, BOX_QUEUED, BOX_UNSURE } from '@fleet/claude';
import { sleep } from '../util.ts';
import { ECHO_MS, KEYS_MEANWHILE, type NoteGuard } from './note.ts';
import { ANSWER_MS, MOVED, type Questions } from './questions.ts';

/**
 * Whose words go in with nobody else's: the supervisor's, held to all that this file says; or Fleet's own for the worker of a task the owner filed (`alone`: a retry,
 * the brief it was never told), held to that alone. Any other prompt's are nobody's here.
 */
export type Whose = 'hers' | 'fleet';

const UNTOLD = 'It asks for a permission Fleet had not told you of yet: read what it asks with fleet_last_message first, then decide';
const UNDRAWN = 'It asks for a permission whose dialog is not on its screen: look at its screen, then try again';
const ONCE = 'It was given your answer to a setup screen a moment ago: look at its screen, and answer what it asks then in a few seconds';
const BESIDE = 'It has keys or a prompt of yours on the way in: wait until those are in, look at its screen, then send the next';
const OWNERS = 'It has the owner\'s keys: they typed in it while yours waited to go in; look again before you try again';
/** What a prompt box says that has no words of anybody's in it: nothing, or grey text. */
const EMPTY: ReadonlyArray<string | null> = [null, BOX_QUEUED, BOX_UNSURE];
/** How long a screen that shows nothing Fleet knows, or is in the middle of a frame, is given to show something. */
const DRAWN_MS = 2000;
/** Longer than keys of hers wait for what was typed before them; what keeps coming ends the wait. */
const SETTLES_MS = 10_000;

/** What it needs of its session. */
export interface HersSession {
  questions(): Questions;
  info(): SessionInfo;
  /** A turn can run in it, by its hooks: none said that the last one ended, though the state be `idle` (questions.ts, `turnOpen`), or its state is another one. One that waits at a permission is one too, and so is one under a question that its terminal alone shows, which is then the state it is told in. */
  works(): boolean;
  /** When a key was last typed into its terminal, the owner's or hers; why nothing may be typed into its prompt box beside a prompt of Fleet's; and what stands in that box, in shell mode or not, as drawn. */
  notes: Pick<NoteGuard, 'inputAt' | 'held' | 'box' | 'inShell' | 'under'>;
  /** Reads the screen anew, once a dialog was drawn and its hook could come. */
  look(): Promise<void>;
  /** Why no key of hers but Esc goes to the question `asked` now, or null: a browser tool's, while the owner holds that browser (typing.ts). */
  held?(asked: Asked | undefined): string | null;
  wait(until: () => boolean, ms: number): Promise<boolean>;
  write(data: string): void;
  event(kind: string): void;
}

export class Hers {
  /** When something that can open something was last typed there (keys of anyone's, an Esc or an answer of Fleet's, a prompt's Enter), when keys of hers were, and when those last answered a setup screen. */
  private at = -Infinity;
  private hersAt = -Infinity;
  private setupAt = -Infinity;
  /** Keys of hers wait to go in: any others are refused at once, as neither may be judged by a screen the other changes. */
  private waiting = false;
  private toldUnknown = false;
  /** Whose alone what stands in the prompt box is: those words went into an empty one, or behind their own, and nobody else typed there since. */
  private own: Whose | null = null;
  get alone(): boolean { return this.own !== null; }
  /**
   * What somebody's keys, typed into the box behind a prompt of hers (or of Fleet's own) since its paste, did with it (null: none came): it stands there with theirs; an Enter of
   * theirs sent both; more was typed after that Enter, so what stands there now is another text; or it was cleared before any Enter of theirs.
   */
  private theirs: 'joined' | 'sent' | 'went on' | 'cleared' | null = null;
  /** The box was seen with words in it as one of those keys came: seen without any at a later one, those were cleared. */
  private stood = false;
  /** An Enter of somebody's sent her prompt with what they typed (`went on`: and they typed on), as far as their keys tell: one read together with other keys is a new line. */
  get sentByThem(): 'sent' | 'went on' | null { return this.theirs === 'sent' || this.theirs === 'went on' ? this.theirs : null; }

  constructor(private readonly s: HersSession) {}

  /** Another claude runs: nothing was typed into it. */
  starts(): void { this.at = this.hersAt = this.setupAt = -Infinity; this.toldUnknown = false; this.own = this.theirs = null; }

  /** What it shows; `words`: the box with some in it that are not of whoever asks, `by`. */
  shows(by: Whose = 'hers'): Showing {
    const q = this.s.questions(), c = q.screen, { state } = this.s.info();
    if (state === 'exited') return 'ended';
    if (c?.trusts) return 'trust';
    // (Before a setup screen: what a hook told of is a question of the worker's, whose words can be those of one.)
    if (q.card || c?.permission || state === 'awaiting-permission') return 'permission';
    if (c?.gate) return 'setup';
    // (Something greyed there that Fleet does not know for a hint is not taken for words: a new hint of Claude Code's would hold back all that is hers.)
    if (c?.box) return this.own !== by && this.s.notes.box() === BOX_HAS_WORDS ? 'words' : 'box';
    return c?.shell ? 'shell' : state === 'spawning' ? 'starting' : c?.menu || c?.offer ? 'menu' : 'unknown';
  }

  /** Why her keys, which the hub judged by the question `asked` (none: it knew of none), are not typed now, or null. */
  refusesKeys(data: string, asked: Asked | undefined, now: number): string | null {
    if (data === KEYS.esc) return null;
    const shows = this.shows();
    return (this.settlesIn(now) > 0 ? BESIDE : null) ?? this.atThis(shows, asked, now) ?? this.told(shows, supervisorKeysRefusal(shows, data));
  }

  /** What the table cannot tell: at a permission only the dialog of the question she read takes them, a setup screen one answer, and the box none beside a prompt. */
  private atThis(shows: Showing, asked: Asked | undefined, now: number): string | null {
    const q = this.s.questions();
    if (shows === 'permission') return !asked ? UNTOLD : q.screen?.menu ? q.refusesTyping(asked, now) ?? this.s.held?.(asked) ?? null : UNDRAWN;
    if (shows === 'trust') return null;
    if (asked) return MOVED; // they were for a question that is over: in its prompt box they would send what somebody left there, and at a login choose
    if (shows === 'setup') return now - this.setupAt < ANSWER_MS ? ONCE : null;
    return shows === 'box' ? this.s.notes.held() : null;
  }

  /** Throws why these words of hers are typed nowhere, if so. */
  mustBePrompt(text: string): void { const refused = supervisorWordsRefusal(text); if (refused) throw new Error(refused); }

  /** Why no prompt of hers is typed now, or null; of Fleet's own (`fleet`), only for words of somebody else's that stand there. */
  refusesPrompt(by: Whose = 'hers'): string | null {
    const shows = this.shows(by);
    return by === 'hers' ? this.told(shows, supervisorPromptRefusal(shows, this.s.questions().card)) : shows === 'words' ? supervisorPromptRefusal(shows) : null;
  }

  /** Refused because Fleet knows nothing of what its screen shows, or its box is in shell mode: the owner is told, once a start. */
  private told(shows: Showing, refused: string | null): string | null {
    if (refused && (shows === 'unknown' || shows === 'shell') && !this.toldUnknown) { this.toldUnknown = true; this.s.event('session.screen.unknown'); }
    return refused;
  }

  /** Something that can open something is typed there, whoever's; `keys`: what somebody typed at the terminal, or an Esc, which can write into the prompt box where that is drawn, in shell mode too (a dialog takes it otherwise). */
  typed(now: number, keys = ''): void {
    this.at = now;
    if (!keys || !(this.own || this.theirs === 'joined' || this.theirs === 'sent')) return;
    const box = this.s.notes.box();
    // (At a question that stands over the box it is not known which of the two takes a key.)
    const over = this.s.notes.under() !== undefined;
    if (box === BOX_NOT_DRAWN && !over && !this.s.notes.inShell()) return;
    // (An Esc writes nothing in either; only while a turn runs, by its screen or by its hooks, can it bring words back into the box, `put`.)
    if (over && keys === KEYS.esc && this.s.questions().screen?.busy === false && !this.s.works()) return;
    this.own = null;
    if (over) { this.theirs = 'joined'; return; }
    if (this.theirs === 'sent') this.theirs = 'went on';
    else this.theirs = keys === KEYS['ctrl-c'] || (this.stood && EMPTY.includes(box)) ? 'cleared' : keys === KEYS.enter ? 'sent' : 'joined';
    this.stood ||= box === BOX_HAS_WORDS;
  }

  /** A prompt of Fleet's is pasted into its box, in this very step: `hers`, the supervisor's, or Fleet's `own`. */
  pasted(hers: boolean, own = false): void { this.own = hers ? 'hers' : own ? 'fleet' : null; this.theirs = null; this.stood = false; }

  private settlesIn(now: number): number { return Math.max(0, this.at + ECHO_MS - now); }

  /** Until what was last typed there had time to show, and the screen was read since. Throws where the owner typed meanwhile (for Fleet's own, anybody): the hub looked at who types before this wait. */
  async settled(by: Whose = 'hers'): Promise<void> {
    const since = Date.now(), hers = by === 'hers';
    do {
      if (Date.now() - since > SETTLES_MS) throw new Error(hers ? BESIDE : KEYS_MEANWHILE);
      await sleep(this.settlesIn(Date.now()));
      await this.s.look();
      for (const end = Date.now() + DRAWN_MS; this.unclear() && Date.now() < end;) {
        await this.s.wait(() => !this.unclear(), end - Date.now());
        await this.s.look();
      }
      const input = this.s.notes.inputAt;
      if (input >= since && (!hers || input > this.hersAt)) throw new Error(hers ? OWNERS : KEYS_MEANWHILE);
    } while (this.settlesIn(Date.now()) > 0);
  }

  /** Nothing Fleet knows is on the screen, or a frame is half drawn, which can show the box without the words in it. */
  private unclear(): boolean { return this.shows() === 'unknown' || this.s.notes.box() === BOX_DRAWING; }

  /** Types her keys, or throws why not. Esc alone, the no, goes at once. */
  async type(data: string, asked?: Asked): Promise<void> {
    if (data === KEYS.esc) { this.put(data); return; }
    if (this.waiting) throw new Error(BESIDE);
    this.waiting = true;
    try {
      await this.settled();
      const refused = this.refusesKeys(data, asked, Date.now());
      if (refused) throw new Error(refused);
      // From the look at the screen to here nothing waits.
      if (this.shows() === 'setup' && /[\r\d]$/.test(data)) this.setupAt = Date.now();
      this.put(data);
    } finally { this.waiting = false; }
  }

  /** (The session says that something was typed, `typed`, as it does of anyone's.) */
  private put(data: string): void {
    const box = this.s.notes.box(), was = this.own === 'hers', own = was || EMPTY.includes(box);
    // An Esc or a ctrl-c stops a turn, which can bring back words of the owner's (a message that waited in Claude Code's queue). An Esc behind words of hers at rest stops none: it closes what a `/` of hers opened.
    const stops = data === KEYS['ctrl-c'] || (data === KEYS.esc && !(was && box === BOX_HAS_WORDS && this.atRest() && !this.s.notes.held()));
    this.s.write(data);
    if (!stops) this.own = own ? 'hers' : null;
    this.hersAt = Date.now();
  }

  /** No turn runs in it, by its hooks and by its screen. */
  private atRest(): boolean { return this.s.info().state === 'idle' && !this.s.works() && this.s.questions().screen?.busy === false; }
}
