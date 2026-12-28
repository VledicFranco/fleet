// The Enter of a prompt whose words stand in the prompt box while a question is open: held, and pressed only once an Enter can do no more than send
// them. Told by what it needs of the session (typing.ts), whose screen it has looked at again just before.

/** How long the Enter of a prompt waits for the prompt box once nothing is asked any more. */
const HELD_ENTER_MS = 10 * 60_000;

/** How long the words have to show in the prompt box once that is back: a frame can show it before them. */
const SHOWS_MS = 2000;
/** Why it is not pressed where they never do. */
const NOT_THERE = 'its prompt box came back without the words: they are not in it to be sent';
/** And where the box has words that somebody typed there as it showed none: an Enter would send those, maybe half a sentence. */
export const NOT_THESE = 'somebody typed into its prompt box, which did not show the words then: what stands there now has to be sent or cleared, in its terminal, before they are sent again';

/** What the held Enter needs of its session. */
export interface HeldEnter {
  /** The process that got the words ended, or is being ended: they are in no other's prompt (after a handoff another process runs there). */
  gone(): boolean;
  /** Reads the screen as it is this moment. */
  look(): Promise<void>;
  /** Whether an Enter can do no more than send what stands in the prompt, and whether something is asked, both as last read. */
  safe(): boolean;
  asking(): boolean;
  /** What its prompt box shows as last drawn; `theirs`: words that need not be those pasted, as somebody typed there while it had none; `drawing`: a frame is half drawn, and tells nothing yet. */
  shows(): 'words' | 'theirs' | 'none' | 'drawing';
  /** Claude has those words, or they wait in its queue: somebody's own Enter sent them. */
  sent(): boolean;
  wait(until: () => boolean, ms: number): Promise<boolean>;
  press(): void;
  undelivered(reason: string): void;
}

/** Presses it once the prompt box is back with the words in it; says so if it never can be pressed. */
export async function pressWhenFree(s: HeldEnter): Promise<void> {
  let until = Date.now() + HELD_ENTER_MS;
  do {
    await s.look();
    if (s.safe() && !s.gone() && s.shows() !== 'words') {
      await s.wait(() => s.gone() || s.sent() || s.shows() === 'words', SHOWS_MS);
      await s.look();
      if (s.sent()) return;
      const shows = s.shows();
      if (s.safe() && !s.gone() && (shows === 'none' || shows === 'theirs')) { s.undelivered(shows === 'none' ? NOT_THERE : NOT_THESE); return; }
    }
    if (s.safe() && !s.gone() && s.shows() === 'words') { s.press(); return; }
    // Never given up beside the question: the words would stay in the prompt and go in with whatever is typed there next.
    if (s.asking()) until = Date.now() + HELD_ENTER_MS;
  } while (!s.gone() && ((Date.now() < until && await s.wait(() => s.gone() || s.safe(), until - Date.now())) || s.asking()));
  // Whoever sent it was told never to send it again: this is all that says it never arrived.
  s.undelivered(s.gone() ? 'its claude stopped before the question was answered' : `its prompt box was not seen again for ${HELD_ENTER_MS / 60_000} minutes`);
}
