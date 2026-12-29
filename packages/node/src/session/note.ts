// Whether a note of Fleet's own may go into a session now (`session.note`): only into the empty prompt box of an idle session, read
// off its screen as drawn (@fleet/claude's boxRefusal), where no other prompt of Fleet's is on its way and no key typed into its
// terminal may still be unseen. Otherwise it is pasted behind somebody's words and goes in with them, in their name. It never
// guesses what keys wrote: it waits for them to show, and then reads the box. It never holds keys back either: keys the owner types between
// its paste and its Enter go in with it, as a prompt that holds Fleet's mark (`[Fleet]`, at its start or behind keys typed in front of it):
// the hub counts a prompt that holds it anywhere as Fleet's, untrusted, never the owner's.
// The other way round holds too: no prompt sent through Fleet (the owner's from a page, hers, a rotation's) is pasted while a note is on
// its way, from its paste until a prompt that holds it is taken, its claude ends, or, typed, it stands nowhere any more (`noteOut`): the
// session idle and its box empty. Else her one prompt would hold the owner's words and Fleet's note, and she reads it all as Fleet's.
// Nor is one pasted while another prompt of Fleet's is being typed, from its paste until it is in, or in Claude Code's queue (`typed`): two
// pasted before an Enter go in as one. So Fleet's prompts go into a session one at a time, each after the one before it is in, or in Claude
// Code's queue, one per line. One that waited for its turn too long is refused by what it takes for the one ahead of it to go in, never by
// which one that is (`held`): it goes in by itself, or it waits for a key at its terminal, which only someone there can press.
import { boxPictures, boxRefusal, BOX_DRAWING, BOX_HAS_WORDS, BOX_QUEUED, boxText, classifyScreen, readsPaste } from '@fleet/claude';
import { Leftover, type DrawnBox } from './leftover.ts';
import { KEYS, keysCanAnswer, promptWords, SHELL_MODE, type SessionInfo } from '@fleet/protocol';
import type { TerminalMirror } from '@fleet/terminal';
import { sleep } from '../util.ts';

/** How long keys typed into it may take to show on its screen: until then nobody can see what they wrote into the box. */
export const ECHO_MS = 2000;
/** The box is looked at twice, this far apart, the second time in the same step as the paste: a frame half drawn shows less than there is. */
export const SECOND_LOOK_MS = 150;
/** How often keys that keep coming, or a frame being drawn, are waited for before the note is refused. */
const LOOKS = 5;
/**
 * How long a prompt that is no note waits for its turn (`inTurn`): its typing after it, well within the hub's wait for its answer. One whose
 * sender's right to prompt can lapse meanwhile (the supervisor's, a task's retry) waits for none (`session.submit` `wait: false`).
 */
export const TURN_MS = 10_000;
// The refusals of a prompt that is no note, each with «already under way»: the hub of the release before, which a rollback brings back
// (ADR-006), answers those words with a 409 too (hub errors.ts nodeError), as this one does.
/**
 * Why a prompt that is no note is refused once its wait for its turn ran out (`held`), whichever prompt of Fleet's is ahead of it (a note,
 * a prompt): that one goes in by itself, its Enter pressed or on its way, or it waits in Claude Code's queue.
 */
export const ON_ITS_WAY = 'another prompt of Fleet\'s is already under way into it, and one typed now would go in with it as one: send it again once that one is in';
/**
 * The same, where that one waits for a key at its terminal, which only someone there can press: a note's words not drawn gone from the
 * box of its idle session, or an Enter held for its prompt box to show again (pressWhenFree), which its screen may never show as one.
 */
export const IN_ITS_BOX = 'another prompt of Fleet\'s is already under way into it and may stand in its prompt box until a key is pressed there, where one typed now would join it: open its terminal to send or clear what stands there, then send it again';
/** Why a prompt that is no note is refused when keys came into its terminal since it was sent: they may stand in its box, and its Enter would send them. */
export const KEYS_MEANWHILE = 'typing into its terminal is already under way: keys came in since this prompt was sent, and it would go in with what they wrote as one: send it again once that is sent or cleared';
/** Why no prompt is pasted, whoever's it is, a note too, while a handoff to another account is under way: its words would go with the claude that is stopped. */
export const HANDING_OFF = 'a handoff of this session is already under way';

/**
 * What the guard reads of its session. `look` brings what the screen shows up to date; `wait` waits until `until` holds, as far as `ms`,
 * looking again whenever the session changes, and `changed` says the guard did.
 */
export interface NoteSession { mirror(): TerminalMirror; info(): SessionInfo; sealed(): boolean; look(): Promise<void>; wait(until: () => boolean, ms: number): Promise<boolean>; changed(): void }

/** Whether `words` hold `want` whole and in its order (both `promptWords`): «no» is in «say no», not in «notification». */
export const holdsWords = (words: string, want: string): boolean => ` ${words} `.includes(` ${want} `);

export class NoteGuard {
  /** Prompts of Fleet's on their way in, notes included, from their submit (a note's: its paste) to their end, Enters held for a question included. */
  private underWay = 0;
  /** Of those, words being typed (`typed`), from their paste until they are in, or in Claude Code's queue: they may stand in the box. */
  private typing = 0;
  /** Of those, Enters held for a question, or for its prompt box to show again (pressWhenFree): their words wait in the box for a key there. */
  private holding = 0;
  /** An Enter of Fleet's waits behind a question, or for its prompt box to show again. */
  get enterHeld(): boolean { return this.holding > 0; }
  /** A spawn's first prompt is not typed yet, or not known to be in or lost. */
  private firstPrompt = false;
  /**
   * When keys last went into its terminal, whoever typed them, what xterm sends by itself included; and keys typed there (`input`: through
   * `session.input`, the owner's or the supervisor's, but what xterm sends by itself, the mouse or focus, which writes nothing in its box).
   */
  private keysAt = 0;
  /** When a key was last typed into its terminal (`keys(true)`: through `session.input`, the owner's or the supervisor's); what xterm
   * sends by itself is none. */
  inputAt = 0;
  /**
   * When one that can write or change words there was (an Enter or an Esc writes none); and when one was, on words of Fleet's on their way in, while the prompt
   * box, that under a question of Claude Code's own too, was drawn without any, or a frame half drawn, which can show none yet (one that can answer
   * a question counts as typed at that then): what it shows since can be that person's alone.
   */
  wroteAt = -Infinity;
  private blankAt = -Infinity;
  /** The words of the note last pasted, until it is seen in a prompt taken or seen nowhere any more (`noteOut`); null when none is out. */
  private out: string | null = null;
  /** How many prompts it took, and the words of the last 16, numbered: a prompt of Fleet's is taken by its own alone (`tookSince`). */
  submits = 0;
  private took16: Array<{ n: number; words: string }> = [];

  /** The images of a message that did not go in, as long as they may stand in its box (leftover.ts): no prompt goes in, whoever's. */
  readonly left: Leftover = new Leftover(() => this.drawnBox());

  constructor(private readonly s: NoteSession) {}

  /** `typed`: the keys somebody typed there; '' for what is none (an answer of Fleet's, what xterm sends by itself). */
  keys(typed = ''): void {
    this.keysAt = Date.now();
    if (!typed) return;
    this.inputAt = this.keysAt;
    if (typed === KEYS.enter || typed === KEYS.esc) return;
    this.wroteAt = this.keysAt;
    if (this.typing && (this.boxWithout() || this.underWithout() || (this.box() === BOX_DRAWING && !keysCanAnswer(typed)))) this.blankAt = this.keysAt;
  }

  /** Whether what the prompt box shows need not be words pasted at `pastedAt`: somebody typed there since, as it was drawn without any, or half drawn. */
  typedInto(pastedAt: number): boolean { return this.blankAt >= pastedAt; }

  /** Runs `f`, a prompt of Fleet's on its way in, or a spawn's first one (`first`) until it is in, or given up. */
  async carrying<T>(f: () => Promise<T>, first = false): Promise<T> {
    if (first) this.firstPrompt = true; else this.underWay++;
    try { return await f(); } finally { if (first) this.firstPrompt = false; else this.underWay--; }
  }

  /**
   * Words of Fleet's are typed, their paste in this very step (a note's, a prompt's), or their Enter is held (`enterHeld`): until what this
   * returns is called (twice is once), no other prompt is pasted (`held`), and no note (`refusal`).
   */
  typed(enterHeld = false): () => void {
    this.underWay++; this.typing++;
    if (enterHeld) this.holding++;
    let on = true;
    return () => {
      if (!on) return;
      on = false;
      this.underWay--; this.typing--;
      if (enterHeld) this.holding--;
      this.looked();
      this.s.changed();
    };
  }

  /**
   * A prompt of Fleet's whose paste is now (`text` as the paste carries it), as it goes in: `taken`, by a prompt it takes from
   * now that holds its words (`tookSince`), or, where `text` is what stands for its pictures alone (`pictures`), that, whatever blanks are in it; `entered`, as its Enter is pressed (the time); `others`, whether it took another meanwhile.
   */
  watch(text: string, pictures = false): { taken: () => boolean; entered: () => number; others: () => boolean } {
    const since = this.submits, at = Date.now();
    let until = Number.POSITIVE_INFINITY;
    return { taken: () => (pictures ? this.took16.some((x) => x.n > since && x.words.replaceAll(' ', '').includes(text.replaceAll(' ', ''))) : this.tookSince(since, text, at, until)), entered: () => (until = Date.now()), others: () => this.submits > since };
  }

  /**
   * Whether a prompt it took after the `submits` count `since` holds these words: another that came first (a background agent's
   * report, what waited in its queue) takes nothing of them.
   */
  private tookSince(since: number, text: string, at: number, until: number): boolean {
    // Its whole words: a short one ("no", "1") is in many another ("notification"), unless keys typed into its box between
    // `at` and its last Enter (`until`) joined its first or last word; one typed after that Enter joins nothing of it.
    const want = promptWords(text), glued = this.inputAt >= at && this.inputAt <= until;
    return this.took16.some((x) => x.n > since && (glued ? x.words.includes(want) : holdsWords(x.words, want)));
  }

  /** A note of Fleet's is pasted, in this very step: until it ends, no other prompt goes in (`noteOut`). */
  pasted(text: string): void { this.out = promptWords(text); }

  /**
   * It took a prompt: one that holds the note out's words, in their order, is the note gone in, alone or with what joined it (keys typed
   * right before or behind it, prompts queued beside it). Another (a background agent's report) leaves it out.
   */
  took(prompt: string): void {
    const words = promptWords(prompt);
    this.took16 = [...this.took16.slice(-15), { n: ++this.submits, words }];
    if (this.out === null || !words.includes(this.out)) return;
    this.out = null;
    this.s.changed();
  }

  /** Its claude ended: what stood in its box or its queue went with it. */
  ended(): void {
    this.left.ended();
    if (this.out === null) return;
    this.out = null;
    this.s.changed();
  }

  /** Its prompt box is drawn without words: empty, or with Claude Code's hint that a message is queued. */
  boxWithout(): boolean { return [null, BOX_QUEUED].includes(this.box()); }

  /** What `box` says of the prompt box that is drawn under a question of Claude Code's own (classify.ts, `over`); undefined where none stands over it. */
  under(): string | null | undefined {
    const m = this.s.mirror();
    return classifyScreen(m.screenText()).over ? boxRefusal({ box: true }, m.drawn()) : undefined;
  }

  /** One stands over it, and the box under it has no words, as `boxWithout`. */
  underWithout(): boolean { const under = this.under(); return under === null || under === BOX_QUEUED; }

  /**
   * Whether words pasted at `pastedAt`, as such a question came, went to it and not into the box under it: that has none, though they had ECHO_MS to show (`took`), or it has
   * some that somebody typed there as it had none (`theirs`). Null: they stand in it, or no such question stands over it.
   */
  async lostUnder(pastedAt: number): Promise<'took' | 'theirs' | null> {
    if (this.underWithout()) await this.s.wait(() => !this.underWithout(), pastedAt + ECHO_MS - Date.now());
    return this.underWithout() ? 'took' : this.under() !== undefined && this.typedInto(pastedAt) ? 'theirs' : null;
  }

  /** Its prompt box is drawn in shell mode, this very moment: whatever is sent there runs as a command. */
  inShell(): boolean { return classifyScreen(this.s.mirror().screenText()).shell; }

  /** Why nothing may be pasted into its prompt box, by the screen as drawn this very moment (@fleet/claude boxRefusal), or null: it is empty. */
  box(): string | null {
    const m = this.s.mirror();
    return boxRefusal(classifyScreen(m.screenText()), m.drawn());
  }

  /** The numbers of the pictures that stand in its prompt box, where nothing else does, by the screen as drawn this very moment. */
  pictures(): number[] {
    const m = this.s.mirror();
    return boxPictures(classifyScreen(m.screenText()), m.drawn());
  }

  /** All that is drawn of it this very moment, also where an offer of Claude Code's own stands over it, for the images left there (leftover.ts). */
  drawnBox(): DrawnBox {
    const m = this.s.mirror(), s = m.drawn(), c = classifyScreen(m.screenText()), box = { box: c.box || c.over };
    return { is: boxRefusal(box, s), text: boxText(box, s), shell: c.shell, reads: readsPaste(s) };
  }

  /**
   * Why a prompt must not be pasted now, by the screen as drawn this very moment, or null: a note of Fleet's is out, not seen taken, and
   * still being typed (its paste, its Enter, an Enter held for a question) or its session is not idle (it may wait in Claude Code's
   * queue): ON_ITS_WAY; or its box is not drawn empty (its words may stand there): IN_ITS_BOX. Synchronous: the paste follows in the same step.
   */
  noteOut(): string | null {
    if (this.out === null) return null;
    if (this.typing || this.s.info().state !== 'idle') return ON_ITS_WAY;
    if (this.box() !== null) return IN_ITS_BOX;
    this.out = null;
    return null;
  }

  /**
   * Its screen was read, or words of Fleet's were typed: a note out that stands nowhere any more (`noteOut`) is no longer out, though no
   * prompt asks now. Else it would stay out into a turn that is not its own, and a prompt then would wait for a note that is nowhere.
   */
  looked(): void { this.noteOut(); this.left.refusal(); }

  /**
   * Why a prompt that is no note must not be pasted now, or null: a note of Fleet's is out (`noteOut`), or other words of Fleet's are being
   * typed (pasted before their Enter, the two would go in as one). Told by what it takes for those to go in: an Enter held waits for a key at
   * its terminal (IN_ITS_BOX), whoever's it is. Images left in its box come before all that. Synchronous: the paste follows in the same step.
   */
  held(): string | null {
    const left = this.left.refusal();
    if (left) return left;
    const note = this.noteOut();
    return this.holding ? IN_ITS_BOX : note ?? (this.typing ? ON_ITS_WAY : null);
  }

  /**
   * A prompt that is no note, on its way from its start: `type` pastes it, given what `typable` gives (it looks at the screen as it is then)
   * once it is its turn (`held`), as far as `ms` (TURN_MS, or 0: refused at once where it is not its turn), else it is refused with why. A question (`asked`, as last read) ends the wait, and the
   * screen as it is then says whether one is asked (refused at once) or was answered meanwhile. Keys typed into its terminal since it was
   * sent refuse it as its turn comes, in the same step as the paste: they may stand in its box, and its Enter would send them, though its
   * sender was judged before them (the hub: a human typing wins). So does a box in shell mode (SHELL_MODE), by the screen as drawn in that step.
   */
  inTurn<P, T>(asked: () => boolean, typable: () => Promise<P>, type: (p: P) => Promise<T>, ms = TURN_MS): Promise<T> {
    return this.carrying(async () => {
      for (const sent = Date.now(), end = sent + ms; ;) {
        // (Images left in its box go by a hand at its terminal alone: nobody waits for that. A box that is not drawn, or half, can be back in a moment.)
        await this.s.wait(() => !this.held() || this.left.stays() || asked(), end - Date.now());
        const p = await typable();
        if (this.inputAt >= sent) throw new Error(KEYS_MEANWHILE);
        const refused = this.held();
        if (!refused && this.inShell()) throw new Error(SHELL_MODE);
        if (!refused) return type(p);
        if (Date.now() >= end || this.left.stays()) throw new Error(refused);
      }
    });
  }

  /**
   * Called before the Enter of words pasted (at `pastedAt`) into a session at work: waits until its box shows them, as far as ECHO_MS from
   * their paste (a loaded machine draws them late), and gives whether they are in Claude Code's queue since: the box that showed them drawn
   * without them after the Enter (empty, or with its hint that a message is queued). Never where they did not show: a box drawn before their
   * paste is empty too. An idle session's Enter waits for nothing (it takes them, or the Enter is pressed again: typing.ts typeIn), but
   * the supervisor's and Fleet's own (`alone`: hers.ts) do, as long: only the box shows whether her words became a shell command, and it is looked at next.
   * From then on they are typed no more (`typed`), and no Enter is pressed for them again: one would send what stands in the box by then.
   */
  async queuing(pastedAt: number, alone = false): Promise<() => boolean> {
    if (this.s.info().state !== 'busy' && !alone) return () => false;
    const shown = await this.s.wait(() => this.box() === BOX_HAS_WORDS, pastedAt + ECHO_MS - Date.now());
    return () => shown && this.boxWithout();
  }

  /** Why a note may not be typed now, by the screen as it is drawn this very moment, or null. Synchronous: the paste follows in the same step. */
  refusal(): string | null {
    const s = this.s.info();
    if (this.s.sealed()) return 'it is Fleet\'s own reader: it takes no notes';
    if (this.underWay || this.firstPrompt || this.noteOut()) return 'another prompt of Fleet\'s goes first';
    const left = this.left.refusal();
    if (left) return left;
    if (Date.now() - this.keysAt < ECHO_MS) return 'keys were typed into it a moment ago, and may not show yet';
    if (s.state !== 'idle') return `it is not idle (${s.state})`;
    return this.box();
  }

  /**
   * The first of the two looks: a frame being drawn is given the time to end, and keys typed a moment ago the time to show, unless its sender's right to prompt it
   * can lapse meanwhile (a task's brief: `wait` false; it is refused at once, and sent again). Throws why not.
   */
  async firstLook(wait = true): Promise<void> {
    for (let looks = 0; ; looks++) {
      const fresh = ECHO_MS - (Date.now() - this.keysAt);
      if (wait && fresh > 0 && looks < LOOKS) { await sleep(fresh); continue; }
      await this.s.look();
      const refused = this.refusal();
      if (refused === BOX_DRAWING && looks < LOOKS) { await sleep(SECOND_LOOK_MS); continue; }
      if (refused) throw new Error(refused);
      return sleep(SECOND_LOOK_MS);
    }
  }
}
