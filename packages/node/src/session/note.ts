// Whether a note of Fleet's own may go into a session now (`session.note`): only into the empty prompt box of an idle session, read
// off its screen as drawn (@fleet/claude's boxRefusal), where no other prompt of Fleet's is on its way and no key typed into its
// terminal may still be unseen. Otherwise it is pasted behind somebody's words and goes in with them, in their name. It never
// guesses what keys wrote: it waits for them to show, and then reads the box.
import { boxRefusal, BOX_DRAWING, classifyScreen } from '@fleet/claude';
import type { SessionInfo } from '@fleet/protocol';
import type { TerminalMirror } from '@fleet/terminal';
import { sleep } from '../util.ts';

/** How long keys typed into it may take to show on its screen: until then nobody can see what they wrote into the box. */
export const ECHO_MS = 2000;
/** The box is looked at twice, this far apart, the second time in the same step as the paste: a frame half drawn shows less than there is. */
export const SECOND_LOOK_MS = 150;
/** How often keys that keep coming, or a frame being drawn, are waited for before the note is refused. */
const LOOKS = 5;

/** What the guard reads of its session. `look` brings what the screen shows up to date; `carried`: no prompt of Fleet's is on its way any more. */
export interface NoteSession { mirror(): TerminalMirror; info(): SessionInfo; sealed(): boolean; look(): Promise<void>; carried(): void }

export class NoteGuard {
  /** Prompts of Fleet's on their way in, from their look (a note's: its paste) to their end, Enters held for a question included. */
  private underWay = 0;
  /** A spawn's first prompt is not typed yet. */
  private firstPrompt = false;
  /** When keys last went into its terminal, whoever typed them. */
  private keysAt = 0;

  constructor(private readonly s: NoteSession) {}

  keys(): void { this.keysAt = Date.now(); }

  /** A prompt of Fleet's is on its way in: from its look (a note's: its paste) until it was taken, queued or given up, an Enter held for a question included. */
  get carries(): boolean { return this.underWay > 0; }

  /**
   * Runs `f`, a prompt of Fleet's on its way in, or a spawn's first one (`first`) until it is typed. The owner's keys wait meanwhile, unless a
   * dialog takes them, and then for the box (keys.ts): the session hears when none is on its way any more.
   */
  async carrying<T>(f: () => Promise<T>, first = false): Promise<T> {
    if (first) this.firstPrompt = true; else this.underWay++;
    try { return await f(); } finally { if (first) this.firstPrompt = false; else this.underWay--; if (!this.underWay) this.s.carried(); }
  }

  /** Why a note may not be typed now, by the screen as it is drawn this very moment, or null. Synchronous: the paste follows in the same step. */
  refusal(): string | null {
    const s = this.s.info();
    if (this.s.sealed()) return 'it is Fleet\'s own reader: it takes no notes';
    if (this.underWay || this.firstPrompt) return 'another prompt of Fleet\'s goes first';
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
