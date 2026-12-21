// Whether a note of Fleet's own may go into a session now (`session.note`): only into the empty prompt box of an idle session, read
// off its screen as drawn (@fleet/claude's boxRefusal), where no other prompt of Fleet's is on its way and no key typed into its
// terminal may still be unseen. Otherwise it is pasted behind somebody's words and goes in with them, in their name. It never
// guesses what keys wrote: it waits for them to show, and then reads the box. It never holds keys back either: keys the owner types between
// its paste and its Enter go in with it, as a prompt that holds Fleet's mark (`[Fleet]`, at its start or behind keys typed in front of it):
// the hub counts a prompt that holds it anywhere as Fleet's, untrusted, never the owner's.
// The other way round holds too: no prompt sent through Fleet (the owner's from a page, hers, a rotation's) is pasted while a note is on
// its way, from its paste until a prompt that holds it is taken, its claude ends, or, typed, it stands nowhere any more (`noteOut`): the
// session idle and its box empty. Else her one prompt would hold the owner's words and Fleet's note, and she reads it all as Fleet's.
// Nor is one pasted while another prompt of Fleet's is being typed, from its paste to its end (`held`): two pasted before an Enter go in
// as one. So Fleet's prompts go into a session one at a time, each after the one before it is in, or in Claude Code's queue, one per line.
import { boxRefusal, BOX_DRAWING, classifyScreen } from '@fleet/claude';
import { promptWords, type SessionInfo } from '@fleet/protocol';
import type { TerminalMirror } from '@fleet/terminal';
import { sleep } from '../util.ts';

/** How long keys typed into it may take to show on its screen: until then nobody can see what they wrote into the box. */
export const ECHO_MS = 2000;
/** The box is looked at twice, this far apart, the second time in the same step as the paste: a frame half drawn shows less than there is. */
export const SECOND_LOOK_MS = 150;
/** How often keys that keep coming, or a frame being drawn, are waited for before the note is refused. */
const LOOKS = 5;
/** How long a prompt that is no note waits for its turn (`turn`): its typing after it, well within the hub's wait for its answer. */
export const TURN_MS = 10_000;
/** Why a prompt that is no note is refused while a note of Fleet's is on its way: it waited for it (`turn`) and it is still there. */
export const NOTE_OUT = 'a note of Fleet\'s is on its way into it, and a prompt typed now would go in with it as one: send it again once the note is in';
/** The same, where the note's typing is over and its idle session's box is not drawn empty: its words may stand there, and wait for a key. */
export const NOTE_LEFT = 'a note of Fleet\'s is on its way into it and may stand in its prompt box, where a prompt typed now would join it: open its terminal to send or clear what stands there, then send it again';
/** The same, while another prompt of Fleet's is being typed into it: they would go in as one. */
export const PROMPT_TYPED = 'another prompt of Fleet\'s is on its way into it, and a prompt typed now would go in with it as one: send it again once that one is in';

/**
 * What the guard reads of its session. `look` brings what the screen shows up to date; `wait` waits until `until` holds, as far as `ms`,
 * looking again whenever the session changes, and `changed` says the guard did.
 */
export interface NoteSession { mirror(): TerminalMirror; info(): SessionInfo; sealed(): boolean; look(): Promise<void>; wait(until: () => boolean, ms: number): Promise<boolean>; changed(): void }

/**
 * What `carrying` carries: a prompt of Fleet's from its submit, words of Fleet's being typed (`typed`: a note's or a prompt's, from its
 * paste to its end, an Enter held for a question included), or a spawn's first prompt until it is typed.
 */
export type Carried = 'prompt' | 'typed' | 'first';

export class NoteGuard {
  /** Prompts of Fleet's on their way in, notes included, from their submit (a note's: its paste) to their end, Enters held for a question included. */
  private underWay = 0;
  /** Of those, the ones being typed, from their paste to their end: their words may stand in the box. */
  private typing = 0;
  /** A spawn's first prompt is not typed yet. */
  private firstPrompt = false;
  /** When keys last went into its terminal, whoever typed them. */
  private keysAt = 0;
  /** The words of the note last pasted, until it is seen in a prompt taken or seen nowhere any more (`noteOut`); null when none is out. */
  private out: string | null = null;

  constructor(private readonly s: NoteSession) {}

  keys(): void { this.keysAt = Date.now(); }

  /** Runs `f`: a prompt of Fleet's on its way in, words of Fleet's typed whose paste is `f`'s first step, or a spawn's first prompt until it is typed. */
  async carrying<T>(f: () => Promise<T>, what: Carried = 'prompt'): Promise<T> {
    if (what === 'first') this.firstPrompt = true; else this.underWay++;
    if (what === 'typed') this.typing++;
    try { return await f(); } finally {
      if (what === 'first') this.firstPrompt = false; else this.underWay--;
      if (what === 'typed') this.typing--;
      this.looked();
      this.s.changed();
    }
  }

  /** A note of Fleet's is pasted, in this very step: until it ends, no other prompt goes in (`noteOut`). */
  pasted(text: string): void { this.out = promptWords(text); }

  /**
   * It took a prompt: one that holds the note out's words, in their order, is the note gone in, alone or with what joined it (keys typed
   * right before or behind it, prompts queued beside it). Another (a background agent's report) leaves it out.
   */
  took(prompt: string): void {
    if (this.out === null || !promptWords(prompt).includes(this.out)) return;
    this.out = null;
    this.s.changed();
  }

  /** Its claude ended: what stood in its box or its queue went with it. */
  ended(): void {
    if (this.out === null) return;
    this.out = null;
    this.s.changed();
  }

  /**
   * Why a prompt must not be pasted now, by the screen as drawn this very moment, or null: a note of Fleet's is out, not seen taken, and
   * still being typed (its paste, its Enter, an Enter held for a question) or its session is not idle (it may wait in Claude Code's
   * queue): NOTE_OUT; or its box is not drawn empty (its words may stand there): NOTE_LEFT. Synchronous: the paste follows in the same step.
   */
  noteOut(): string | null {
    if (this.out === null) return null;
    if (this.typing || this.s.info().state !== 'idle') return NOTE_OUT;
    const m = this.s.mirror();
    if (boxRefusal(classifyScreen(m.screenText()), m.drawn()) !== null) return NOTE_LEFT;
    this.out = null;
    return null;
  }

  /**
   * Its screen was read, or words of Fleet's were typed: a note out that stands nowhere any more (`noteOut`) is no longer out, though no
   * prompt asks now. Else it would stay out into a turn that is not its own, and a prompt then would wait for a note that is nowhere.
   */
  looked(): void { this.noteOut(); }

  /**
   * Why a prompt that is no note must not be pasted now, or null: a note of Fleet's is out (`noteOut`), or other words of Fleet's are being
   * typed (PROMPT_TYPED: pasted before their Enter, the two would go in as one). Synchronous: the paste follows in the same step.
   */
  held(): string | null { return this.noteOut() ?? (this.typing ? PROMPT_TYPED : null); }

  /** A prompt that is no note waits, as far as `ms`, for its turn (`held`), or until `refused` (a question opened: it is refused at once). */
  turn(refused: () => boolean, ms: number): Promise<boolean> { return this.s.wait(() => !this.held() || refused(), ms); }

  /** Why a note may not be typed now, by the screen as it is drawn this very moment, or null. Synchronous: the paste follows in the same step. */
  refusal(): string | null {
    const s = this.s.info();
    if (this.s.sealed()) return 'it is Fleet\'s own reader: it takes no notes';
    if (this.underWay || this.firstPrompt || this.noteOut()) return 'another prompt of Fleet\'s goes first';
    if (Date.now() - this.keysAt < ECHO_MS) return 'keys were typed into it a moment ago, and may not show yet';
    if (s.state !== 'idle') return `it is not idle (${s.state})`;
    const m = this.s.mirror();
    return boxRefusal(classifyScreen(m.screenText()), m.drawn());
  }

  /** The first of the two looks: keys typed a moment ago are given the time to show, and a frame being drawn the time to end. Throws why not. */
  async firstLook(): Promise<void> {
    for (let looks = 0; ; looks++) {
      const fresh = ECHO_MS - (Date.now() - this.keysAt);
      if (fresh > 0 && looks < LOOKS) { await sleep(fresh); continue; }
      await this.s.look();
      const refused = this.refusal();
      if (refused === BOX_DRAWING && looks < LOOKS) { await sleep(SECOND_LOOK_MS); continue; }
      if (refused) throw new Error(refused);
      return sleep(SECOND_LOOK_MS);
    }
  }
}
