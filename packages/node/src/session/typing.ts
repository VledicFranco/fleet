// All that goes into a session's terminal, and when: keys as they come, prompts as bracketed pastes acknowledged by UserPromptSubmit, their
// Enter, and the key that answers what it asks. Whose turn it is, is note.ts's; what is the supervisor's goes in only where the screen lets
// it (hers.ts); an Enter that has to wait is held-enter.ts's. Told by what it needs of its session (TypingSession, managed-session.ts).
import type { Asked, RpcResults, SessionInfo } from '@fleet/protocol';
import { bracketedPaste, holdsReportTag, KEYS, pasteable, planRefused, promptWords, supervisorPromptRefusal, typedKeys } from '@fleet/protocol';
import { BOX_DRAWING, BOX_HAS_WORDS, BOX_QUEUED, BOX_UNSURE } from '@fleet/claude';
import type { PtyProcess } from '@fleet/terminal';
import { sleep } from '../util.ts';
import { stopsTurn } from './cut.ts';
import { typeFirst, type Typed, type Unsent } from './first-prompt.ts';
import { NOT_THESE, pressWhenFree, type HeldEnter } from './held-enter.ts';
import { Hers, type Whose } from './hers.ts';
import { CLEARS } from './leftover.ts';
import { HANDING_OFF, NoteGuard, TURN_MS, type NoteSession } from './note.ts';
import { ANSWER_MS, answerKeys, type Questions } from './questions.ts';

/** How long an answer waits for a dialog whose hook came before it was drawn. */
const DRAWN_MS = 2000;
/** How long somebody's own Enter behind words of the supervisor's, or what they typed there, has to show. */
const THEIRS_MS = 4000;
/** Why no Enter of Fleet's is pressed behind words of the supervisor's, or Fleet's own (`Whose`): it would send somebody's, maybe half a sentence, with them (F12). What stands there then; and where nothing does. */
const JOINED = 'somebody typed into its prompt box before anything said that it was taken: ';
/**
 * Why no yes is typed to a browser tool's question while the owner holds that browser (ADR-040): the hold is asked before a tool's question is drawn, so a
 * question that stood there as they took over has passed it, and a yes would run the tool in the tab under their hand. A no goes in.
 */
export const BROWSER_HELD = 'The owner is using its browser themselves right now (they took it over in Fleet), and this asks to run a browser tool there: a yes waits until they hand the browser back. Answer it then; a no can be given now';
/** A browser tool, or a tool the screen alone tells of (its hook did not come: classify.ts names it `tool`), which may be one. */
const BROWSER_TOOL = /^(?:mcp__playwright__|tool$)/;
const STANDS = `${JOINED}what stands there now has to be sent or cleared, in its terminal`, EMPTIED = `${JOINED}that box is empty now, and nothing says that Claude has it`;

/** Why words are given back that a question of Claude Code's own took as they were pasted: the box under it does not show them. */
export const TOOK = 'It began to ask something as this was typed, and its prompt box does not show the words: answer that in its terminal, then send them again';

/** How long Claude Code has to read the pictures whose paths were pasted, and to show each in its prompt box (ADR-044). */
const PICTURES_SHOW_MS = 12_000;
/** Why a message with pictures is given back: nothing was sent, and they may stand in its box (leftover.ts). */
const BACK = `so nothing was sent. Look at its prompt box, in its terminal: only if images or paths stand there, ${CLEARS}. Then send this again`;
const NO_IMAGES = `Its prompt box does not show the images, ${BACK}`, KEYS_IN = `Keys came into its terminal as the images went in, ${BACK}`, STOPPED = `A Stop came as the images went in, ${BACK}`;
const ASKED_IN = `It began to ask something as the images went in, ${BACK.replace('sent. ', 'sent. Answer that first. ')}`, ENDED = 'Its claude ended as the images went in, so nothing was sent';

/** The pictures that words go in behind (`typePictures`). */
interface Pictured { shown: string; halted(): boolean; left(): void }

/** What it needs of its session, beside what a note does. */
export interface TypingSession extends NoteSession {
  /** Its process now, if it has one. */
  pty(): PtyProcess | null;
  /** What it is told to be but for a question that its terminal alone shows (managed-session.ts, `base`). */
  base(): SessionInfo;
  /** What it asks, and what its screen shows of that; another one after each start. */
  questions(): Questions;
  /** Reads the screen again a moment from now. */
  lookSoon(): void;
  /** Its process is being ended, or it was removed: nothing held goes in any more. */
  over(): boolean;
  /** Whether a handoff takes `p` away, or another claude runs in its place: what was typed into `p`, or taken by it, goes on nowhere. */
  moved(p: PtyProcess | null): boolean;
  /** Whether the owner holds the browser it works in now: its own, or the one it joined (the daemon knows; a session without one says no). */
  browserHeld(): boolean;
  event(kind: string, data: Record<string, unknown>): void;
}

export class Typing {
  /** Whether a note of Fleet's may go in now, and whether one is on its way (note.ts). */
  readonly notes: NoteGuard;
  /** What of the supervisor's may be typed into it now (hers.ts). */
  readonly hers: Hers;
  /** A sealed session was given its text: from then on its screen shows other people's words, and only hooks count. */
  given = false;
  /** When a key that stops a turn was last typed into it, whoever did (cut.ts). */
  stopKeyAt = 0;
  /** Fleet typed there what is the tag of a report or can become one (`holdsReportTag`; or the supervisor a `<`, key by key): from then on none of its prompts is told as one (`reportIn`), as nobody can tell those from what was sent. */
  wroteTag = false;

  constructor(private readonly s: TypingSession) {
    this.notes = new NoteGuard(s);
    this.hers = new Hers({ questions: () => s.questions(), info: () => s.info(), works: () => s.base().state !== 'idle' || s.questions().turnOpen, notes: this.notes, look: () => this.settled(), held: (asked) => this.heldBrowser(asked),
      wait: (until, ms) => s.wait(until, ms), write: (data) => { this.wroteTag ||= data.includes('<'); this.write(data, { human: true }); }, event: (kind) => s.event(kind, {}) });
  }

  write(data: string, opts: { human?: boolean } = {}): void {
    const p = this.s.pty();
    if (!p) throw new Error('session is not running');
    const typed = opts.human ? typedKeys(data) : ''; // what xterm sends by itself (focus, the mouse) is no key typed there
    if (typed || !opts.human) this.hers.typed(Date.now(), data === KEYS.esc ? data : typed); // an Esc or an answer of Fleet's too: what it opens may not show yet
    this.notes.keys(typed); this.keyed(typed);
    if (stopsTurn(data)) this.stopKeyAt = Date.now();
    p.write(data); // at once, the owner's too, also while a prompt of Fleet's goes in: never held (docs/spec.md «Submitting a prompt»)
  }

  /** Esc, for whoever stops the turn: at a question it is the no. */
  interrupt(): void { this.write(KEYS.esc); this.keyed(KEYS.esc); }

  /** Keys that can answer what it asks were typed: a question that still stands once they had their time to show is asked anew. */
  private keyed(data: string): void { if (this.s.questions().typed(data, Date.now())) this.lookLater(); }
  private lookLater(): void { setTimeout(() => this.s.lookSoon(), ANSWER_MS).unref(); }

  /**
   * Types a choice into the permission dialog that is open. Never blind: with none open the digit would land in the prompt, and
   * with another one open the owner would allow what they never read.
   */
  async answerPermission(choice: number, asked?: Asked): Promise<void> {
    // Judged against the card the caller saw: a dialog that takes its place meanwhile is another one's.
    asked ??= this.s.info().pendingPermission ?? undefined;
    await this.settled(choice === 3);
    const refused = this.s.info().state === 'awaiting-permission' ? this.s.questions().refusesTyping(asked, Date.now(), choice === 3) : 'It asks for nothing now';
    const held = refused ?? (choice === 3 ? null : this.heldBrowser(asked));
    if (held) throw new Error(held);
    this.write(answerKeys(choice, this.s.questions().screen?.options ?? [], this.s.questions().chooses));
    this.s.questions().answer(choice !== 3, Date.now());
    this.lookLater();
  }

  /** Why no yes goes to the question `asked`, or to the one that stands there, now: a browser tool's, while the owner holds that browser. In the same step as the key. */
  private heldBrowser(asked?: Asked): string | null {
    const tools = [asked?.tool, this.s.info().pendingPermission?.tool];
    return tools.some((t) => t !== undefined && BROWSER_TOOL.test(t)) && this.s.browserHeld() ? BROWSER_HELD : null;
  }

  /** Reads the screen, once a dialog whose hook came was drawn and the hook of one that was drawn could come. */
  private async settled(no = false): Promise<void> {
    await this.s.look();
    if (!this.s.questions().screen?.menu && this.s.info().state === 'awaiting-permission') {
      await this.s.wait(() => this.s.questions().screen?.menu === true || this.s.info().state !== 'awaiting-permission', DRAWN_MS);
      await this.s.look();
    }
    const settle = this.s.questions().settlesIn(Date.now(), no);
    if (settle > 0) { await sleep(settle + 20); await this.s.look(); } // (a timer can ring a few ms early)
  }

  /** Why nothing may be typed into it, as last read. */
  private asking(): string | null { return this.s.questions().refusesPrompt(this.s.info()); }

  /** Whether an Enter can do no more than send what stands in the prompt, as last read. A sealed one can ask nothing, and is not read. */
  private enterIsSafe(): boolean {
    return !this.asking() && (this.s.sealed() || this.s.questions().screen?.box === true);
  }

  /** The screen as it is this moment, not as it was when it was last read: what is typed next must not answer a question. */
  private async asks(whose: Whose | null): Promise<string | null> {
    await this.s.look();
    return (whose && this.hers.refusesPrompt(whose)) ?? this.asking();
  }

  /** The Enter of words that stand in `p`'s prompt while a question is open (held-enter.ts). `sent`, `shows`: as there. `lost`: it is never pressed though that one still runs, and why. */
  private holdEnter(p: PtyProcess, { sent, shows }: Pick<HeldEnter, 'sent' | 'shows'>, press: () => void, lost: (why: string) => void): Promise<void> {
    const gone = () => this.s.pty() !== p || this.s.over();
    return pressWhenFree({ gone, look: () => this.s.look(), safe: () => this.enterIsSafe(), asking: () => this.asking() !== null, sent, shows,
      wait: (until, ms) => this.s.wait(until, ms), press, undelivered: (reason) => { if (!gone()) lost(reason); this.s.event('session.submit.undelivered', { reason }); } });
  }

  /**
   * Types the prompt, then sends Enter separately (spike C5); waits for UserPromptSubmit as the ack. Refused while Claude Code
   * asks something (promptRefusal): the question stays open and the words stay with whoever wrote them. `emptyBox`: a note of
   * Fleet's (session.note), refused unless its box is empty (note.ts), looked at last in the same step as the paste. Any other is on its
   * way from its start, so no note slips in, and first waits for its turn, or is refused (note.ts, inTurn): one at a time, never one prompt with another.
   * `over`: whether it was given up while it waited (a spawn's first prompt, `promptWhenReady`): then nothing is typed. `follow` is given what becomes of it once it is typed.
   * `wait: false`: refused at once where it is not its turn, nothing typed: its sender may lose the right to prompt it while it waits.
   * `hers`: the supervisor's words, whoever sends them: only into a prompt box Fleet sees with no words of somebody else's in it, looked at once what was last typed there
   * shows (hers.ts), and no Enter once somebody typed there since her paste (`mixed`, `left`): `reason` says so to whoever sent them.
   * `alone`: Fleet's own words for the worker of a task the owner filed, held to the same (and to nothing else that hers are held to).
   * `pictures`: gives the paths of the pictures that go with it (ADR-044), only into a prompt box Fleet sees with no words in it; `text` may be empty then. Asked in the very step they are pasted, so a message refused before that took none.
   */
  async submit(text: string, only: { emptyBox?: boolean; wait?: boolean; hers?: boolean; alone?: boolean; pictures?: () => readonly string[]; over?: () => boolean; follow?: (typed: Typed) => void } = {}): Promise<RpcResults['session.submit']> {
    if (only.hers) this.hers.mustBePrompt(text);
    const whose = only.hers ? 'hers' : only.alone ? 'fleet' : null;
    if (only.emptyBox) {
      await this.notes.firstLook(only.wait !== false);
      const p = await this.typable(whose), refused = this.notes.refusal();
      if (refused) throw new Error(refused);
      return this.typeIn(p, text, true, whose);
    }
    const { pictures } = only;
    if (pictures) return this.notes.inTurn(() => this.asking() !== null, () => this.typable(whose, true), (p) => this.typePictures(p, text, pictures));
    const type = (p: PtyProcess) => { if (only.over?.()) throw new Error('it was given up while it waited'); return this.typeIn(p, text, false, whose, only.follow); };
    return this.notes.inTurn(() => this.asking() !== null, () => this.typable(whose), type, only.wait === false ? 0 : TURN_MS);
  }

  /** Its process, if nothing is asked by the screen as it is this moment; throws why not. `drawn`: what goes in needs its prompt box read: a frame half drawn is given its time. */
  private async typable(whose: Whose | null, drawn = false): Promise<PtyProcess> {
    if (whose) await this.hers.settled(whose); else await this.s.look();
    if (drawn && this.notes.box() === BOX_DRAWING) { await this.s.wait(() => this.notes.box() !== BOX_DRAWING, DRAWN_MS); await this.s.look(); }
    const open = (whose && this.hers.refusesPrompt(whose)) ?? this.asking(), p = this.s.pty(); // (in the same step as its last look: a frame drawn since can lack the words in its box)
    if (this.s.moved(p)) throw new Error(HANDING_OFF);
    if (!p) throw new Error('session is not running');
    if (open) throw new Error(open);
    return p;
  }

  /**
   * Pictures and the words they go with: Claude Code takes a picture by the path of its file, pasted, and shows `[Image #1]` in its box once it has read it. The paths
   * are a paste of their own, for a line of the words that ends as a picture's path does would be taken for one of them; the words follow once the box shows
   * each picture and nothing else. Refused with nothing typed where the box has words, and with no Enter where it does not come to show them, or a Stop, a key or a question came since: then they
   * are left there, and no other prompt goes in before that box is seen without them (leftover.ts).
   */
  private async typePictures(p: PtyProcess, text: string, take: () => readonly string[]): Promise<RpcResults['session.submit']> {
    const box = this.notes.box();
    if (box !== null && box !== BOX_QUEUED && box !== BOX_UNSURE) throw new Error(box === BOX_HAS_WORDS ? 'It has words in its prompt box, which would go in with the images: send or clear them in its terminal, then send this again' : `It is not ready for images: ${box}`);
    const paths = take();
    const typed = this.notes.typed(), pastedAt = Date.now();
    const keys = () => this.notes.inputAt >= pastedAt, gone = () => this.s.pty() !== p || this.s.moved(p);
    const halted = () => this.stopKeyAt >= pastedAt;
    // Of the claude that got them, also where a handoff is to end it: that can fail, and it goes on with them in its box. As it ends they are gone (note.ts).
    const left = (seen: boolean) => { if (this.s.pty() === p) this.notes.left.leave(paths.length, pastedAt, seen); };
    const back = (reason: string) => { left(false); this.s.event('session.submit.undelivered', { reason }); return { accepted: false, reason }; };
    this.hers.pasted(false, false);
    p.write(bracketedPaste(paths.join('\n')));
    try {
      await this.s.wait(() => gone() || halted() || keys() || this.asking() !== null || this.notes.pictures().length === paths.length, PICTURES_SHOW_MS);
      await this.s.look();
      if (this.s.moved(p)) { left(false); return { accepted: false, cut: true }; }
      if (gone()) return back(ENDED);
      if (halted()) return back(STOPPED);
      if (keys()) return back(KEYS_IN);
      if (this.asking()) return back(ASKED_IN);
      const shown = this.notes.pictures();
      if (shown.length !== paths.length) return back(NO_IMAGES);
      return this.typeIn(p, text, false, null, undefined, { shown: shown.map((n) => `[Image #${n}]`).join(' '), halted, left: () => left(true) }); // its paste is in this very step
    } finally { typed(); }
  }

  /** The paste (of a note of Fleet's: `note`), its Enter and the wait for it to be taken; typed (note.ts) until it is in, or queued. Nothing in it throws. `pictures`: what stands in the box for its pictures (`shown`), alone where it has no words; whether a Stop came since they went in; and what to do where they stay there. */
  private async typeIn(p: PtyProcess, text: string, note: boolean, whose: Whose | null, follow?: (typed: Typed) => void, pictures?: Pictured): Promise<RpcResults['session.submit']> {
    const sent = pasteable(text), wordless = pictures !== undefined && !promptWords(sent), take = wordless ? this.notes.watch(pictures.shown, true) : this.notes.watch(sent), taken = take.taken; // by its own UserPromptSubmit alone (note.ts)
    let lost: string | null = null, waits = false;
    follow?.({ taken, lost: () => lost });
    const wasLimited = this.s.info().state === 'limited', working = this.s.info().state === 'busy';
    const settled = () => taken() || this.s.moved(p) || this.s.info().state === 'exited' || (!wasLimited && this.s.info().state === 'limited');
    // Nothing below may throw once the text is pasted: the hub reads an error answer as "not typed" and offers the
    // suggestion again (hub errors.ts, unsent). All of it goes to the process that got the words, and is nothing once that ended.
    // Always a bracketed paste: if the TUI is busy (startup, MCP init) it may read the text and the Enter in one
    // chunk; without paste markers it would treat the whole thing as a paste and turn the Enter into a newline.
    this.given = true;
    this.wroteTag ||= holdsReportTag(sent);
    if (note) this.notes.pasted(sent);
    const typed = this.notes.typed(), pastedAt = Date.now(), enter = () => { p.write(KEYS.enter); this.hers.typed(Date.now()); };
    // By what was typed, never by what the box shows: their words can show late, or a frame be half drawn. An Enter of their own can have sent both: its hook, or their words, are given the time to come.
    const mixed = () => whose !== null && !this.hers.alone;
    const left = async (): Promise<RpcResults['session.submit']> => {
      const sent = () => this.hers.sentByThem, stand = () => this.notes.box() === BOX_HAS_WORDS;
      if (sent() || this.notes.boxWithout()) await this.s.wait(() => settled() || (!sent() && stand()), THEIRS_MS);
      if (this.s.moved(p)) return { accepted: false, cut: true }; // theirs and hers went with the claude that is stopped (as below)
      if (taken() || this.s.pty() !== p) return { accepted: taken() };
      // Sent by them while it works: it waits in Claude Code's queue, whose hook comes only as the turn ends. Said not sent, she would order it twice. (Words that
      // stand there with no key after that Enter are these: it was a new line.)
      if (sent() && !(stand() && sent() === 'sent') && (this.s.info().state === 'busy' || this.asking() !== null || this.notes.box() === BOX_QUEUED)) return { accepted: false, queued: true };
      const reason = this.notes.boxWithout() || this.notes.underWithout() ? EMPTIED : STANDS;
      this.s.event('session.submit.undelivered', { reason });
      return { accepted: false, reason };
    };
    this.hers.pasted(whose === 'hers', whose === 'fleet');
    // Behind pictures on a line of its own; and never an empty paste: Claude Code would look for a picture in the computer's own clipboard.
    if (!wordless) p.write(bracketedPaste(pictures === undefined ? text : `\n${text}`));
    try {
      await sleep(250);
      const queued = await this.notes.queuing(pastedAt, whose !== null); // at work, or hers, or Fleet's own: once its box shows them, 2 s at most, as only then where they went shows
      const open = await this.asks(whose), here = this.s.pty() === p && !this.s.moved(p);
      if (here && mixed()) return await left();
      if (here && pictures?.halted()) { this.s.event('session.submit.undelivered', { reason: STOPPED }); return { accepted: false, reason: STOPPED }; }
      if (open && here) {
        // A question opened in that moment: the Enter waits until it is answered. (A box that is only not recognised holds nothing back here,
        // or a new Claude Code could stop every prompt.)
        const went = await this.notes.lostUnder(pastedAt);
        if (went && !settled()) {
          const reason = went === 'took' ? TOOK : NOT_THESE;
          this.s.event('session.submit.undelivered', { reason });
          return { accepted: false, reason };
        }
        if (this.s.moved(p)) return { accepted: false, cut: true };
        // Sent by a key of the owner's meanwhile, it is in, or in the queue. (Behind keys typed there `left` looks at the box.)
        const others = () => this.notes.typedInto(pastedAt), held: Pick<HeldEnter, 'sent' | 'shows'> = {
          sent: () => taken() || (this.notes.inputAt > pastedAt && !others() && this.notes.box() === BOX_QUEUED),
          shows: () => (mixed() ? 'words' : this.notes.boxWithout() ? 'none' : this.notes.box() === BOX_DRAWING ? 'drawing' : others() ? 'theirs' : 'words'),
        };
        waits = true;
        let looks: Promise<unknown> | null = null; // it is on its way until that is told: the next one's paste would make their keys forgotten, and its words be read as hers
        void this.holdEnter(p, held, () => { if (mixed()) looks = left().then((r) => { lost = r.reason ?? null; }); else enter(); }, (why) => { lost = why; pictures?.left(); }).then(() => looks).finally(this.notes.typed(true));
        return { accepted: false, queued: true };
      }
      if (this.s.moved(p)) return { accepted: false, cut: true }; // no Enter for a claude that is stopped: its sender is told to send them again
      const entered = take.entered();
      enter();
      let behind = false; // seen behind another prompt that took its turn: its box drawn without its words while it waits
      await this.s.wait(() => { behind ||= take.others() && this.notes.boxWithout(); return settled() || queued(); }, 4000);
      const inQueue = !settled() && queued();
      if (inQueue) { typed(); await this.s.wait(settled, entered + 4000 - Date.now()); }
      const swallowed = () => (whose !== null || !inQueue) && !settled() && this.s.pty() === p && this.s.info().state === 'idle';
      if (swallowed()) await this.s.look();
      if (swallowed() && this.enterIsSafe()) {
        // Still idle, no UserPromptSubmit: confirm once more. In an empty prompt box an Enter is a no-op; in what the first one opened (/resume) it
        // would take the marked entry (so none is pressed for the supervisor, nor for Fleet's own, where those words are gone from the box: only the hook, which can be late, is waited for).
        // Once somebody typed a key there since the first, it would send what they wrote, maybe half a sentence: whatever the box shows, as a first one that was taken can still show there.
        // Nor once one that stops a turn was typed since, from the page too: the box can show again what they stopped, and it would start that anew.
        const theirs = mixed();
        if (!inQueue && !theirs && this.notes.wroteAt < entered && this.stopKeyAt < entered && !(whose && this.notes.boxWithout())) { this.s.event('session.submit.retry', {}); take.entered(); enter(); }
        await this.s.wait(settled, 6000);
        if (theirs && !settled() && !this.notes.boxWithout()) return await left();
      }
      if (this.s.moved(p)) return { accepted: false, cut: true }; // taken or not: what a handoff takes away is not said to be in
      if (taken()) return { accepted: true };
      // Typed while it works, or behind another prompt that took its turn, its box seen without its words then or now (its Enter
      // went into no dialog): it stands in Claude Code's own queue, also when a question of that turn came meanwhile.
      const other = working || inQueue || behind || (take.others() && (await this.s.look(), this.notes.boxWithout()));
      return { accepted: false, ...(other && (this.s.info().state === 'busy' || this.s.info().state === 'awaiting-permission') ? { queued: true } : {}) };
    } finally {
      // Not taken, and not seen gone from the box: the next prompt would carry them.
      if (pictures && !waits && !taken()) pictures.left();
      typed();
    }
  }

  /** How often it was stopped for good, or its claude ended and no other took its place. */
  private ends = 0;
  /** It was, now: a first prompt that did not go in is given up, whatever is started there later. */
  stopped(): void { this.ends++; this.s.changed(); }
  /** Tells whether it was since this was called: also where one runs there again. */
  overSince(): () => boolean { const ends = this.ends; return () => this.ends !== ends; }

  /**
   * A spawn's first prompt (SpawnParams.prompt), typed once the session is idle (first-prompt.ts); the supervisor's (`hers`), at its prompt box. `again` is called where it is
   * to go in once more. Gives why it did not go in, or null.
   */
  promptWhenReady(prompt: string, hers = false, limitMs?: number, again = () => {}): Promise<Unsent | null> {
    const over = this.overSince(), state = () => this.s.info().state, idle = () => state() === 'idle';
    const asks = () => ['trust', 'permission', 'setup', 'menu'].includes(this.hers.shows());
    let typed: Typed | null = null;
    const taken = () => this.s.info().firstPrompt === null || typed?.taken() === true; // by another hand too (managed-session.ts)
    return this.notes.carrying(() => typeFirst({ over, idle, asks, taken, ready: (refused) => idle() && !asks() && (!(hers || refused) || this.hers.shows() === 'box'), keptOut: () => this.keptOut(),
      rests: () => (idle() || state() === 'limited') && !asks() && !this.notes.enterHeld && !this.s.over(), lost: () => typed?.lost() ?? null, again: () => { typed = null; again(); },
      wait: (until, ms) => this.s.wait(until, ms), claude: () => this.s.pty(), moved: (p) => this.s.moved(p), event: (kind, data) => this.s.event(kind, data),
      type: () => this.submit(prompt, { hers, over: () => over() || taken(), follow: (t) => { typed = t; } }) }, limitMs), true);
  }
  /** What keeps a first prompt out of a session that was idle, as it is this moment. */
  private keptOut(): string | null {
    const { state, limitHit } = this.s.info(), shows = this.hers.shows();
    if (state === 'busy') return 'It is at work on something else';
    if (state === 'limited') return planRefused(limitHit?.message) ? 'Claude Code refuses its account, whose plan has ended or is unpaid' : 'Its account is out of usage';
    if (shows === 'words') return 'It has words in its prompt box that are not part of this: they have to be sent or cleared first, in its terminal';
    return shows === 'box' || shows === 'shell' ? supervisorPromptRefusal(shows) : 'It shows no prompt box that Fleet can see';
  }
}
