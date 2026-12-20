// Where the owner's keys (`session.input`) go while a prompt of Fleet's is on its way into the session, and while any of them still wait.
// Each goes where the screen stood when it came, as last read, and only by a look that is current: it read all the terminal printed, no key
// went in since, and what the last key did had the time to show (something was printed after it, or `ECHO_MS` passed). Into a dialog while
// one stands there by such a look, or, where the look was not, while the next one still shows that same dialog: one key a look, for a key can
// close it. Anything else waits for the prompt box, behind Fleet's prompt, and goes in once a look shows the box with nothing asked, as it
// came, one `session.input` a look: an Enter or an Esc read in one chunk with other keys is not what was typed (a new line, an Alt+key). So a
// key typed for the box never answers a question drawn since, and never goes in with Fleet's words, in its sender's name. Keys typed at a
// dialog that is gone or another one now, and keys that waited too long for the box, are dropped, and the session says how many came (never
// what they were): late, never into what they were not typed for.
import { sameDialog, type Dialog, type ScreenClass } from '@fleet/claude';
import { ECHO_MS } from './note.ts';

/** How long the owner's keys wait for the prompt box once no prompt of Fleet's is on its way. */
export const KEYS_WAIT_MS = 60_000;

/** What the keys read of their session, and do to it. */
export interface KeysSession {
  /** A prompt of Fleet's is on its way in. */
  carries(): boolean;
  /** The screen as last read. */
  screen(): ScreenClass | null;
  /** The number of the last chunk its terminal printed (the mirror's `seq`). */
  printed(): number;
  /** The prompt box stood there at the last look, and nothing was asked: what is typed goes into it. */
  boxFree(): boolean;
  /** Into its terminal. */
  type(keys: string): void;
  /** Keys of the owner's (as many `session.input`s as came) that were never typed, and why. */
  dropped(inputs: number, reason: string): void;
  /** Look at the screen again soon. */
  lookAgain(): void;
}

export class OwnerKeys {
  /** For the prompt box, in their order. */
  private box: string[] = [];
  /** Typed at this dialog after a look that may have been out of date: the next one tells whether it still stands there. */
  private unsure: { dialog: Dialog; keys: string[] } | null = null;
  /** Until when those for the box wait, once no prompt of Fleet's is on its way. */
  private until = Infinity;
  /** Keys that went into its terminal, anybody's, and of the last of them the last chunk printed before it and when it went in; of the last look, the last chunk it read and how many keys had gone in when it began. */
  private keysIn = 0;
  private key = { seq: -1, at: 0 };
  private last = { seq: -1, keysIn: -1 };

  constructor(private readonly s: KeysSession) {}

  /** Keys went into its terminal, anybody's: until a look reads what they did, no look is current. */
  typed(): void { this.keysIn++; this.key = { seq: this.s.printed(), at: Date.now() }; }

  /** A look begins. What it returns is called with the last chunk the look read, as it reads the screen. */
  look(): (seq: number) => void {
    const keysIn = this.keysIn;
    return (seq) => { this.last = { seq, keysIn }; };
  }

  /** Whether the last look read all its terminal printed, no key went in since, and what the last key did had the time to show. */
  private get current(): boolean {
    return this.last.seq === this.s.printed() && this.last.keysIn === this.keysIn && (this.last.seq > this.key.seq || Date.now() - this.key.at >= ECHO_MS);
  }

  /** Whether it takes these keys of the owner's, to type them later or never. False: they go into the terminal now. */
  takes(keys: string): boolean {
    this.expire();
    if (this.unsure) { this.unsure.keys.push(keys); return true; }
    if (!this.s.carries() && !this.box.length) return false;
    const c = this.s.screen();
    if (!c?.menu) { this.box.push(keys); return true; }
    if (this.current) return false;
    this.unsure = { dialog: c.dialog, keys: [keys] };
    this.s.lookAgain();
    return true;
  }

  /** At the end of each look, once one is current: a key typed at a dialog goes into it if it still stands there, else none does; those for the box go in once it is free, one a look. */
  looked(): void {
    if (!this.current) { if (this.unsure || (this.box.length && !this.s.carries())) this.s.lookAgain(); return; }
    const u = this.unsure, c = this.s.screen();
    if (u && c?.menu && sameDialog(u.dialog, c.dialog)) {
      this.s.type(u.keys.shift()!);
      if (u.keys.length) this.s.lookAgain(); else this.unsure = null;
      return;
    }
    if (u) { this.unsure = null; this.s.dropped(u.keys.length, 'typed at a dialog that is not there any more'); }
    this.expire();
    if (!this.box.length || this.s.carries() || !this.s.boxFree()) return;
    this.s.type(this.box.shift()!);
    this.until = this.box.length ? Date.now() + KEYS_WAIT_MS : Infinity;
    if (this.box.length) this.s.lookAgain();
  }

  /** No prompt of Fleet's is on its way any more: those for the box wait for it, `KEYS_WAIT_MS` at most. */
  carried(): void {
    if (!this.box.length) return;
    this.until = Date.now() + KEYS_WAIT_MS;
    this.s.lookAgain();
  }

  /** Its claude ended: what waits goes nowhere. */
  drop(reason: string): void {
    const inputs = this.box.length + (this.unsure?.keys.length ?? 0);
    this.box = [];
    this.unsure = null;
    this.until = Infinity;
    if (inputs) this.s.dropped(inputs, reason);
  }

  private expire(): void {
    if (!this.box.length || this.s.carries() || Date.now() < this.until) return;
    const inputs = this.box.length;
    this.box = [];
    this.until = Infinity;
    this.s.dropped(inputs, `its prompt box was not seen again for ${KEYS_WAIT_MS / 1000} s`);
  }
}
