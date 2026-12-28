// What Claude writes in a worker's running turn (ADR-043), gathered from Claude Code's MessageDisplay hook, which brings whole lines as they are drawn. While a message is
// written it goes to the hub as it comes, for the pages alone. A message that something of its turn came after is filed once, as an event; the turn's last one is the answer,
// which the Stop hook brings whole, and is not filed. Nothing of it is written on this computer's disk, but for an event that waits for the hub (link/outbox.ts).
import { WORDS_AT_ONCE, WORDS_LIVE, type MoreWords, type Words as Said } from '@fleet/protocol';
import { conversationId } from '@fleet/claude';

/** What an event keeps of one message, as of an answer (signals.ts). */
export const KEPT_CHARS = 4000;
/** So many of one turn are filed; the last of them says so. A turn says little between its steps: one that says more would crowd the rest out of the hub's log. */
export const KEPT_OF_TURN = 100;
/**
 * A call's hook and the words before it are two requests, and either can come first (the call's came 3 and 18 ms before them: docs/spikes/tui-web/results/2026-12-27-message-display.md).
 * Words that begin this soon after a call began stand before it: what Claude says of a call comes after the call has run and a model has read what it gave. A line it writes between
 * two calls of one message, or words that come later than this, would stand on the wrong side.
 */
export const TIE_MS = 500;
/** What comes within this goes to the hub together. */
export const TOGETHER_MS = 100;
/** Stands where words were lost. */
const HOLE = '\n\n…\n\n';

interface Message extends Said {
  /** The number of the batch that comes next, and whether the last one came. */
  next: number;
  final: boolean;
  /** Something of its turn came after it: it is not the answer. */
  followed: boolean;
  /** How much of it the hub was sent. */
  sent: number;
}

export interface WordsHost {
  /** The hub on the link shows them (its welcome says `words`): no other is sent any, live or filed. */
  read(): boolean;
  live(said: MoreWords[]): void;
  /** As an event of the kind WORDS_KEPT. */
  file(data: Record<string, unknown>): void;
  /** The conversation the session is in: a copy in the background tells its own by the same hook. */
  conversation(): string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const plain = (s: string): string => s.replace(/\s+/g, ' ').trim();

export class Words {
  /** Those of the turn that are neither filed nor the answer yet, the oldest first. */
  private open: Message[] = [];
  /** When the calls of the last moment began, the oldest first. */
  private calls: number[] = [];
  private filed = 0;
  /** The last that were closed: a batch of theirs that comes after all begins no message. */
  private closed: string[] = [];
  private timer: NodeJS.Timeout | null = null;
  private lastSent = 0;

  constructor(private readonly host: WordsHost) {}

  /** Takes a hook that brings words, and says whether it was one. A helper's are not its session's, nor another conversation's. */
  took(p: Record<string, unknown>, now = Date.now()): boolean {
    if (p.hook_event_name !== 'MessageDisplay') return false;
    const id = str(p.message_id), index = Number(p.index);
    if (!id || id.length > 100 || !Number.isInteger(index) || index < 0 || this.closed.includes(id) || !this.own(p)) return true;
    let m = this.open.find((x) => x.id === id);
    if (!m) {
      for (const x of [...this.open]) this.file(x);
      const call = this.calls.find((t) => now - t <= TIE_MS && t <= now);
      m = { id, at: new Date(call ?? now).toISOString(), text: '', next: 0, final: false, followed: call !== undefined, sent: 0 };
      this.open.push(m);
    }
    // Claude Code waits for each batch's answer before it sends the next: one that was passed over does not come any more.
    if (index < m.next || m.final) return true;
    const text = `${index > m.next ? HOLE : ''}${str(p.delta)}`;
    if (index > m.next) m.lost = true;
    if (m.text.length + text.length > WORDS_LIVE) m.cut = true;
    m.text = (m.text + text).slice(0, WORDS_LIVE);
    m.next = index + 1;
    m.final = p.final === true;
    if (m.final && m.followed) this.file(m); else this.soon();
    return true;
  }

  /** What another hook means for them, before it is told itself. For one that ends a turn with an answer: which of them that is, and its place. */
  before(p: Record<string, unknown>, now = Date.now()): { said?: { id: string; at: string } } {
    if (!this.own(p)) return {};
    const name = p.hook_event_name;
    if (name === 'PreToolUse') {
      this.calls = [...this.calls.filter((t) => now - t <= TIE_MS), now].slice(-KEPT_OF_TURN);
      for (const m of [...this.open]) { m.followed = true; if (m.final) this.file(m); }
    } else if (name === 'Stop') {
      const answer = plain(str(p.last_assistant_message)), last = answer ? this.open.findLast((m) => m.text.trim()) : undefined;
      // The page has all of it that was written before it hears that the turn is over: the event brings only its beginning.
      this.send();
      // One before the last that the answer holds too is a part of it.
      if (last) for (const m of [...this.open]) if (m === last || m.text.split(HOLE).every((x) => answer.includes(plain(x)))) this.close(m);
      this.over();
      return last && this.host.read() ? { said: { id: last.id, at: last.at } } : {};
    } else if (name === 'StopFailure' || name === 'UserPromptSubmit' || name === 'SessionEnd') this.over();
    return {};
  }

  /** The turn is over, or its claude: what it had said of it and no answer holds is filed as it stands. */
  over(): void {
    for (const m of [...this.open]) this.file(m);
    this.calls = [];
    this.filed = 0;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Another hub, or the same one anew, has none of it: all there is goes again. */
  again(): void {
    for (const m of this.open) m.sent = 0;
    this.send();
  }

  private own(p: Record<string, unknown>): boolean {
    const id = conversationId(p.transcript_path);
    return p.agent_id === undefined && (id === null || id === this.host.conversation());
  }

  private close(m: Message): void {
    this.open = this.open.filter((x) => x !== m);
    this.closed = [...this.closed, m.id].slice(-WORDS_AT_ONCE);
  }

  private file(m: Message): void {
    this.close(m);
    if (!m.text.trim() || this.filed >= KEPT_OF_TURN || !this.host.read()) return;
    this.filed++;
    this.host.file({ id: m.id, at: m.at, text: m.text.slice(0, KEPT_CHARS), ...(m.cut || m.text.length > KEPT_CHARS ? { cut: true } : {}), ...(m.lost ? { lost: true } : {}), ...(m.final ? {} : { stopped: true }), ...(this.filed === KEPT_OF_TURN ? { last: true } : {}) });
  }

  private soon(): void {
    const wait = this.lastSent + TOGETHER_MS - Date.now();
    if (wait <= 0 || wait > TOGETHER_MS) this.send(); // (a clock that was set back waits for nothing)
    else this.timer ??= setTimeout(() => this.send(), wait);
  }

  private send(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const more = this.open.filter((m) => m.text.trim() && m.text.length > m.sent);
    if (!more.length || !this.host.read()) return;
    this.lastSent = Date.now();
    this.host.live(more.map((m) => ({ id: m.id, at: m.at, from: m.sent, text: m.text.slice(m.sent), ...(m.cut ? { cut: true } : {}), ...(m.lost ? { lost: true } : {}) })));
    for (const m of more) m.sent = m.text.length;
  }
}
