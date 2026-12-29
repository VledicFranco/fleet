// What a message with images that did not go in leaves behind (ADR-044): its images stand in the session's prompt box, or are still on their
// way there, for Claude Code reads a pasted path in its own time and nothing calls that off, a Ctrl-C neither (seen with 2.1.358). Any prompt
// typed then would carry them. So none is, whoever's, until the box is seen without them. Fleet does not clear it: a Ctrl-C there stops the
// turn of a session at work, ends one whose box is empty as another comes right behind it, and takes along what somebody typed there. The
// screen alone says when it is over; it is kept nowhere, for the box goes with its claude as the node ends.

/** How the prompt box is drawn this very moment (note.ts). */
export interface BoxDrawn {
  /** Without words. */
  boxWithout(): boolean;
  /** How many images stand in it, beside words too; and whether Claude Code says that it reads a paste. */
  imagesInBox(): number;
  readsPaste(): boolean;
}

/** After this long since its paste an image that was never seen in the box is not awaited any more: five times what one is given to come (typing.ts). */
const LATE_MS = 60_000;
/** How its box is cleared: tried with 2.1.358, whose box one Ctrl-C empties of images, paths and words while no turn runs. */
export const CLEARS = 'open its terminal and, while it is not at work, press Ctrl-C there once, which clears that box; then send this again';
/** nodeError (hub errors.ts) reads «It has» and «It is» as a refusal by the state of things (409). */
export const STAYS = `It has images of a message that did not go in, or their paths, in its prompt box, and this would go in with them: ${CLEARS}`;
export const MAY_COME = 'It is possibly still reading images of a message that did not go in, and this would go in with them: send this again in a minute';

export class Leftover {
  private of: { count: number; at: number; seen: boolean } | null = null;
  constructor(private readonly s: BoxDrawn) {}

  /** `count` images pasted at `at` are left there. `seen`: all of them stood in the box. */
  leave(count: number, at: number, seen = false): void { this.of = { count, at, seen }; this.refusal(); }

  /** Its claude ended, and its box with it. */
  ended(): void { this.of = null; }

  /** Why no prompt goes in, by the screen as drawn this very moment, or null. An empty box counts once all of them were seen there: before that they may be yet to come. */
  refusal(): string | null {
    const { of, s } = this;
    if (!of) return null;
    of.seen ||= s.imagesInBox() >= of.count;
    if (!s.boxWithout()) return STAYS;
    if (!of.seen && (Date.now() - of.at < LATE_MS || s.readsPaste())) return MAY_COME;
    this.of = null;
    return null;
  }
}
