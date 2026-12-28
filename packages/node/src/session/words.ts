// What Claude writes in a worker's running turn (ADR-043), gathered from Claude Code's MessageDisplay hook, which brings whole lines as they are drawn. While a message is
// written it goes to the hub as it comes, for the pages alone. A message that something of its turn came after is filed once, as an event; the turn's last one is the answer,
// which the Stop hook brings whole. Nothing of it is written on this computer's disk, but for an event that waits for the hub (link/outbox.ts).
import { WORDS_AT_ONCE, WORDS_LIVE, type MoreWords, type Words as Said } from '@fleet/protocol';
import { conversationId } from '@fleet/claude';

/** What an event keeps of one message, as of an answer (signals.ts). */
export const KEPT_CHARS = 4000;
/** So many messages of one turn are filed, each at most twice: again once it is known to stand elsewhere (`stands`). The last of them says so. A turn says little between its steps: one that says more would crowd the rest out of the hub's log. */
export const KEPT_OF_TURN = 100;
/**
 * A call's hook and the words before it are requests of their own, and the calls' come first: each as Claude has written what it is given, the words as the message is done, 5.6 s after the
 * hook of a call with a long text (docs/spikes/tui-web/results/2026-12-27-message-display.md). So words stand before all the calls that have none before them yet, however long ago they began, as
 * long as one is open, or the last ended this short a time ago: later words are about what they gave. (Those before a quick call came 45 ms after its end; new ones 695 ms after, at the soonest.)
 * That is what is known at once, and can be wrong: one call can end while the next of its message is still written. The hook that all the calls of a message are over (PostToolBatch) names
 * them, those that were refused too, and puts right what stands elsewhere.
 */
export const ENDED_MS = 250;
/** Claude Code tells the end of a turn without waiting for the last words of its answer: those come at most this much later. */
export const CROSS_MS = 2000;
/** What comes within this goes to the hub together. */
export const TOGETHER_MS = 100;
/** Stands where words were lost. */
const HOLE = '\n\n…\n\n';

interface Message extends Said {
  /** When its first batch came: `at`, but for one that stands before a call that was told sooner. */
  came: string;
  /** The number of the batch that comes next, and whether the last one came. */
  next: number;
  final: boolean;
  /** Something of its turn came after it: it is not the answer. */
  followed: boolean;
  /** All the calls of its message ended after it: it is no answer. */
  settled?: true;
  /** As it was filed, the last that its turn may file. */
  last?: true;
  /** How much of it the hub was sent. */
  sent: number;
}

/** `said`: words stood before it as it began. */
interface Call { id: string; began: number; ended: number | null; said: boolean }

export interface WordsHost {
  /** The hub on the link shows them (its welcome says `words`), or the one that was there last did: else none goes, live or filed. */
  read(): boolean;
  live(said: MoreWords[]): void;
  /** As an event of the kind WORDS_KEPT. */
  file(data: Record<string, unknown>): void;
  /** The conversation the session is in: a copy in the background tells its own by the same hook. */
  conversation(): string;
}

/** What the event of another hook says beside its own. `said`: the message its answer is, and that one's place. `aside`: it is of another conversation, and ends no turn of this one. */
export interface Beside { said?: { id: string; at: string }; aside?: true }

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const plain = (s: string): string => s.replace(/\s+/g, ' ').trim(), letters = (s: string): string => s.replace(/[^\p{L}\p{N}]+/gu, '');
/** The two come by two hooks: only their letters and digits count, where there are any. */
const alike = (part: string): ((s: string) => string) => (letters(part) ? letters : plain);
const holds = (answer: string, part: string): boolean => { const by = alike(part); return by(answer).includes(by(part)); };
const same = (answer: string, text: string): boolean => { const by = alike(text); return by(answer) === by(text); };

export class Words {
  /** The one that is neither filed nor the answer yet. */
  private now: Message | null = null;
  /** The calls with no words before them yet, all of one message. */
  private calls: Call[] = [];
  /** All that began since the last message whose calls were told to be over. */
  private made: Call[] = [];
  /** Words came, and no call since: the next has its words. */
  private spoke = false;
  /** Those of this turn that were filed: one of them may turn out to be its answer. */
  private filed: Message[] = [];
  /** How many of this turn were. */
  private kept = 0;
  /** The one a prompt was taken in the middle of: it was filed as far as it was, and may go on. */
  private halved: Message | null = null;
  /** What the last turn answered in words that have not all come, when it ended, and which prompt it was on (`prompt_id`; '' where the hook does not say). */
  private answered: { text: string; at: number; prompt: string; /** Another prompt was taken since. */ past?: true } | null = null;
  /** The last that were closed: a batch of theirs that comes after all begins no message. */
  private closed: string[] = [];
  private timer: NodeJS.Timeout | null = null;
  private lastSent = 0;

  constructor(private readonly host: WordsHost) {}

  /** Takes a hook that is for them alone, and says whether it was one: it brings words, or says that all the calls made together are over. A helper's are not its session's, nor another conversation's. */
  took(p: Record<string, unknown>, now = Date.now()): boolean {
    if (p.hook_event_name === 'PostToolBatch') { if (this.own(p)) this.allOver(p.tool_calls, now); return true; }
    if (p.hook_event_name !== 'MessageDisplay') return false;
    const id = str(p.message_id), index = Number(p.index);
    if (!id || id.length > 100 || !Number.isInteger(index) || index < 0 || !this.own(p)) return true;
    if (this.now?.id !== id) {
      if (this.halved?.id === id && !this.now) this.goOn(this.halved, now);
      else if (this.closed.includes(id) || this.ofTheAnswer(p, now)) return true;
      else {
        if (this.now) this.file(this.now);
        const call = this.callAfter(now), came = new Date(now).toISOString();
        this.now = { id, at: call === undefined ? came : new Date(call).toISOString(), came, text: '', next: 0, final: false, followed: call !== undefined, sent: 0 };
      }
    }
    const m = this.now!;
    // Claude Code waits for each batch's answer before it sends the next: one that was passed over does not come any more.
    if (index < m.next || m.final) return true;
    const text = `${index > m.next ? HOLE : ''}${str(p.delta)}`;
    if (index > m.next) m.lost = true;
    if (m.text.length + text.length > WORDS_LIVE) m.cut = true;
    m.text = (m.text + text).slice(0, WORDS_LIVE);
    m.next = index + 1;
    m.final = p.final === true;
    delete m.stopped;
    if (m.final && m.followed) this.file(m); else this.soon();
    return true;
  }

  /** What another hook means for them, before it is told itself, and what its event says of them. */
  before(p: Record<string, unknown>, now = Date.now()): Beside {
    const name = p.hook_event_name, ends = name === 'Stop' || name === 'StopFailure' || name === 'UserPromptSubmit';
    if (!this.own(p)) return ends ? { aside: true } : {};
    if (name === 'PreToolUse') {
      const call = { id: str(p.tool_use_id), began: now, ended: null, said: this.spoke };
      if (this.calls.every((c) => c.ended !== null && now - c.ended > ENDED_MS)) this.calls = []; // (calls that wait for each other begin as the one before ends)
      if (!this.spoke) this.calls = [...this.calls, call].slice(0, KEPT_OF_TURN);
      this.made = [...this.made, call].slice(-KEPT_OF_TURN);
      this.spoke = false;
      if (this.now) { this.now.followed = true; if (this.now.final) this.file(this.now); }
    } else if (name === 'PostToolUse' || name === 'PostToolUseFailure') {
      for (const c of this.made) if (c.id === str(p.tool_use_id)) c.ended = now;
    } else if (name === 'Stop') return this.answer(str(p.last_assistant_message), now, str(p.prompt_id));
    else if (name === 'UserPromptSubmit') {
      const m = this.now, late = this.answered;
      this.over();
      this.halved = m && !m.final ? m : null;
      if (late?.prompt && p.prompt_id) this.answered = { ...late, past: true }; // (by their prompt, its words can be told from those of the turn that begins)
    } else if (ends || name === 'SessionEnd') this.over();
    return {};
  }

  /** The turn is over, or its claude: what it had said of it and is no answer is filed as it stands. */
  over(): void {
    if (this.now) this.file(this.now);
    this.calls = this.made = [];
    this.spoke = false;
    this.filed = [];
    this.kept = 0;
    this.halved = this.answered = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Another hub, or the same one anew, has none of it: all there is goes again. */
  again(): void {
    if (this.now) this.now.sent = 0;
    this.send();
  }

  /** Somebody stopped the turn, as the screen shows: no hook says so. What was being written stands as it is, and says that it may have been cut short. */
  stopped(): void {
    const m = this.now;
    if (!m || m.final || m.stopped) return;
    m.stopped = true;
    this.send(true);
  }

  /** A turn ended with `text`: the message that is, by its words, or none (they may not have come yet: `ofTheAnswer`). Its place is where it was said, whatever call seemed to come after it. */
  private answer(text: string, now: number, prompt: string): Beside {
    // (One that a call was told after, and whose last batch never came, is a sentence from before that call, though the answer may say it again.)
    const m = this.now, isIt = m !== null && !m.settled && m.text.trim() !== '' && text !== '' && m.text.split(HOLE).every((x) => holds(text, x)) && (!m.followed || m.at !== m.came || same(text, m.text));
    // The page has all of it that was written before it hears that the turn is over: the event brings only its beginning.
    this.send();
    const last = isIt ? m : this.filed.findLast((x) => x.final && !x.cut && !x.settled && same(text, x.text));
    if (isIt) this.close(m);
    this.over();
    if (text && !(last && same(text, last.text))) this.answered = { text, at: now, prompt };
    return last && this.host.read() ? { said: { id: last.id, at: last.came } } : {};
  }

  /**
   * All the calls of one message are over, those it names. What was said since the first of them began is of that message, and its first words stand before that call, unless some stood there
   * already: then these came between two of its calls, and stay. Where none came yet, those that come next still can be its own. The next message's first call can be told sooner.
   */
  private allOver(named: unknown, now: number): void {
    const ids = new Set(Array.isArray(named) ? named.map((c) => str((c as { tool_use_id?: unknown } | null)?.tool_use_id)) : []), its = this.made.filter((c) => ids.has(c.id)), [first] = its;
    if (!first) return;
    const next = this.made.slice(this.made.lastIndexOf(its.at(-1)!) + 1), until = next[0]?.began ?? Infinity;
    const words = [...this.filed, ...(this.now ? [this.now] : [])].filter((m) => Date.parse(m.came) < until), begins = first.said ? undefined : words.find((m) => Date.parse(m.came) >= first.began);
    const placed = begins?.settled === true; // (by the calls it stood before: only a clock that was set back since says that it came after these)
    this.made = next;
    for (const c of its) c.ended ??= now;
    for (const m of words) m.settled = true;
    if (next.length) this.calls = this.calls.filter((c) => next.includes(c));
    else { this.calls = first.said || begins ? [] : its; this.spoke = false; }
    if (begins && !placed) this.stands(begins, new Date(first.began).toISOString());
  }

  /** It stands there, before a call: it is no answer, and is kept. */
  private stands(m: Message, at: string): void {
    const moved = m.at !== at;
    m.at = at;
    if (m !== this.now) { if (moved) this.tell(m); return; }
    m.followed = true;
    if (m.final) this.file(m); else if (moved) { m.sent = 0; this.send(); }
  }

  /** Whether words that begin now are the last of a turn that was told as over: its answer has them. */
  private ofTheAnswer(p: Record<string, unknown>, now: number): boolean {
    const a = this.answered, prompt = str(p.prompt_id);
    if (!a || now - a.at > CROSS_MS || (a.past || (prompt && a.prompt) ? prompt !== a.prompt : false) || !holds(a.text, str(p.delta))) return false;
    this.closed = [...this.closed, str(p.message_id)].slice(-WORDS_AT_ONCE);
    return true;
  }

  /** The one that a prompt was taken in the middle of goes on under that prompt, whole. */
  private goOn(m: Message, now: number): void {
    this.halved = null;
    this.closed = this.closed.filter((x) => x !== m.id);
    m.at = m.came = new Date(now).toISOString();
    m.sent = 0;
    m.followed = false;
    this.spoke = true;
    this.now = m;
  }

  /** When the call that words which begin now stand before began. Undefined: they are about what the last calls gave, or no call was told yet. */
  private callAfter(now: number): number | undefined {
    const { calls } = this, last = calls.at(-1), ended = Math.max(...calls.map((c) => c.ended ?? now));
    this.calls = [];
    this.spoke = !last || now < last.began || now - ended > ENDED_MS;
    return this.spoke ? undefined : calls[0].began;
  }

  private own(p: Record<string, unknown>): boolean {
    const id = conversationId(p.transcript_path);
    return p.agent_id === undefined && (id === null || id === this.host.conversation());
  }

  private close(m: Message): void {
    if (this.now === m) this.now = null;
    this.closed = [...this.closed, m.id].slice(-WORDS_AT_ONCE);
  }

  private file(m: Message): void {
    this.close(m);
    if (!m.text.trim() || !this.host.read()) return;
    if (this.kept >= KEPT_OF_TURN) { if (m.sent) this.host.live([{ id: m.id, at: m.at, from: 0, text: '' }]); return; } // (nobody keeps it: no page shows it any more)
    this.kept++;
    if (this.kept === KEPT_OF_TURN) m.last = true;
    this.filed = [...this.filed, m].slice(-WORDS_AT_ONCE);
    this.tell(m);
  }

  /** As an event: a page shows the last one of a message. */
  private tell(m: Message): void {
    this.host.file({ id: m.id, at: m.at, text: m.text.slice(0, KEPT_CHARS), ...(m.cut || m.text.length > KEPT_CHARS ? { cut: true } : {}), ...(m.lost ? { lost: true } : {}), ...(m.final ? {} : { stopped: true }), ...(m.last ? { last: true } : {}) });
  }

  private soon(): void {
    const wait = this.lastSent + TOGETHER_MS - Date.now();
    if (wait <= 0 || wait > TOGETHER_MS) this.send(); // (a clock that was set back waits for nothing)
    else this.timer ??= setTimeout(() => this.send(), wait);
  }

  /** What is new of it. `anyway`: also where only its marks are. */
  private send(anyway = false): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const m = this.now;
    if (!m?.text.trim() || (m.text.length === m.sent && !anyway) || !this.host.read()) return;
    this.lastSent = Date.now();
    this.host.live([{ id: m.id, at: m.at, from: m.sent, text: m.text.slice(m.sent), ...(m.cut ? { cut: true } : {}), ...(m.lost ? { lost: true } : {}), ...(m.stopped ? { stopped: true } : {}) }]);
    m.sent = m.text.length;
  }
}
