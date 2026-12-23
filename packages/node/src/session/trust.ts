// The question whether to trust a session's folder, which Claude Code asks once per account before anything else, and the one yes Fleet may
// type there: the owner's word, a handoff that carries it, or a folder Fleet made itself (a login, a usage check). A yes is one start's (A-23).
// Pure: the screen and the time are passed in.
import { KEYS, type SessionInfo } from '@fleet/protocol';
import { ANSWER_MS } from './questions.ts';

/** The dialog's cursor (❯) is on the accept option. */
const YES_MARKED = /❯\s*(?:\d\.\s*)?Yes, I trust this folder/;
/** A key is given this long to show before the next one. */
const KEY_MS = 600;
/** Why another yes is not taken: one is one, and a second press of the button would be written down as another (F32). */
const GIVEN = 'It was given that yes already: look at what it shows in a few seconds';

export class TrustGate {
  /** Why this start may say yes, once; null: it may not. */
  private yes: string | null = null;
  private keyAt = 0;
  /** When a yes was last typed at this start's question. */
  private yesAt = -Infinity;
  private gotPast = false;

  get given(): boolean { return this.yes !== null; }
  /** This start got past the question, or was asked none: its prompt box stood, or it took a prompt. Not known of one the node has not seen run. */
  get past(): boolean { return this.gotPast; }

  /** A claude starts: a yes given to the one before it is over. `carried`: this start is a handoff's, of a session past the question where it was. */
  starts(carried: boolean): void { this.yes = carried ? 'folder already trusted by the owner on the previous account' : null; this.gotPast = false; this.yesAt = -Infinity; }
  /** The owner said yes in Fleet. Why it is not taken, or null: one is on its way, or was typed so short ago that nobody can say it was lost. */
  accept(now: number): string | null {
    if (this.given || now - this.yesAt < ANSWER_MS) return GIVEN;
    this.yes = 'accepted by the owner in Fleet';
    return null;
  }
  /** Its prompt box stands, or it took a prompt: the question is behind it, and a yes that was not needed is over. */
  passed(): void { this.yes = null; this.gotPast = true; }

  /**
   * The key to type at the question on the screen (`text`), or null; `used`: why, where it spends the yes. Never Enter blind: the dialog
   * defaults to «No, exit» and an early key can be dropped while it mounts, so down until «Yes, I trust this folder» is marked, then Enter.
   */
  key(role: SessionInfo['role'], text: string, now: number): { key: string; used: string | null } | null {
    if (!(role === 'login' || role === 'probe' || this.given) || now - this.keyAt <= KEY_MS) return null;
    this.keyAt = now;
    if (!YES_MARKED.test(text)) return { key: KEYS.down, used: null };
    const used = this.yes;
    this.yes = null;
    this.yesAt = now;
    return { key: KEYS.enter, used };
  }
}
