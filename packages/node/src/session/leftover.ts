// What a message with images that did not go in leaves behind (ADR-044): its images stand in the session's prompt box, or are still on their
// way there, for Claude Code reads a pasted path in its own time and nothing calls that off, a Ctrl-C neither (seen with 2.1.358). Any prompt
// typed then would carry them. So none is, whoever's, until the box is seen without them. Fleet does not clear it: a Ctrl-C there stops the
// turn of a session at work, ends one whose box is empty as another comes right behind it, and takes along what somebody typed there. The
// screen alone says when it is over; it is kept nowhere, for the box goes with its claude as the node ends.
import { BOX_DRAWING, BOX_HAS_WORDS, BOX_NOT_DRAWN, BOX_QUEUED, BOX_UNSURE } from '@fleet/claude';

/** How the prompt box is drawn this very moment: what @fleet/claude's boxRefusal says of it, what stands in it (boxText), whether it is in shell mode, and whether Claude Code says that it reads a paste. */
export interface DrawnBox { is: string | null; text: string; shell: boolean; reads: boolean }

/** After this long since its paste an image that was never seen in the box is not awaited any more: five times what one is given to come (typing.ts). */
const LATE_MS = 60_000;
/** One of Fleet's paths, which Claude Code left as words (pictures.ts). */
const PATH = /[\\/]pictures[\\/][0-9a-f]{32}\./;
/** How its box is cleared: tried with 2.1.358, whose box one Ctrl-C empties of images, paths and words while no turn runs, and which another right after it ends. */
export const CLEARS = 'press Ctrl-C there once while it is not at work, which clears that box (a second one right after ends Claude)';
/** nodeError (hub errors.ts) reads «It has» and «It is» as a refusal by the state of things (409). */
export const STAYS = `It has images of a message that did not go in, or their paths, in its prompt box, and this would go in with them: open its terminal and ${CLEARS}; then send this again`;
export const MAY_COME = 'It is possibly still reading images of a message that did not go in, and this would go in with them: send this again in a minute';
export const HIDDEN = 'It is not showing its prompt box, where images of a message that did not go in may stand, and this would go in with them: look there, in its terminal, then send this again';

export class Leftover {
  private of: { count: number; at: number; seen: boolean } | null = null;
  constructor(private readonly drawn: () => DrawnBox) {}

  /** `count` images pasted at `at` are left there. `seen`: all of them stood in the box. */
  leave(count: number, at: number, seen = false): void { this.of = { count, at, seen }; this.refusal(); }

  /** Its claude ended, and its box with it. */
  ended(): void { this.of = null; }

  /**
   * Why no prompt goes in, by the screen as drawn this very moment, or null. It is over once the box is drawn without them: empty, or with greyed text that is no words of
   * anybody's, also where Fleet does not know it. That counts once all of them were seen there: before that they may be yet to come. Shell mode has a refusal of its own (note.ts), and
   * the box of another agent's is not the one they stand in: neither ends it, nor is refused for it.
   */
  refusal(): string | null {
    const { of } = this;
    if (!of) return null;
    const { is, text, shell, reads } = this.drawn(), images = text.match(/\[Image#\d+\]/g)?.length ?? 0;
    of.seen ||= images >= of.count;
    if (shell) return null;
    if (is === BOX_HAS_WORDS || images || PATH.test(text)) return STAYS;
    if (is === BOX_DRAWING || is === BOX_NOT_DRAWN) return HIDDEN;
    if (!of.seen && (Date.now() - of.at < LATE_MS || reads)) return MAY_COME;
    if (is === null || is === BOX_QUEUED || is === BOX_UNSURE) this.of = null;
    return null;
  }

  /** Whether that is so until somebody does something, or a while from now: a box that is not drawn can be back in a moment. */
  stays(): boolean { return ![null, HIDDEN].includes(this.refusal()); }
}
