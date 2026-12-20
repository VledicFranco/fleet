// Who sent a prompt Lysica took (A-17). Claude Code's hook gives the words and never the sender: it also fires when a
// background agent reports back, when another session sends a message and when a scheduled task runs
// (https://code.claude.com/docs/en/hooks, «UserPromptSubmit», read 2026-12-20), and a page can write what those say. So
// the hub keeps each prompt it was given to type, with who asked by their credential, until her session takes a prompt of
// those very words; any other has no sender, what was typed in her terminal included: keys say neither what they leave in
// her box nor which screen they answer, and the hub keeps none of them (P-3). What the routes were given waits on the hub's
// file (ADR-016; `audit.prompt` has it too), for a release may replace the hub before her turn ends. What was given while
// her session stood at a gate (a login screen) is kept nowhere: it may be a login code.
import type { EventEmitter } from 'node:events';
import { visible } from '@fleet/memory';
import type { Actor, FleetEvent, NewFleetEvent, SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { FeatureState } from '../store/index.ts';

export const SENT = 'prompts.sent';
/**
 * A prompt on its way: when it was sent (ms), by whom, and of its words as Claude Code writes them (`body`) the first
 * PROMPT_CAP characters, how many there are (`size`) and the last END (`end`). A hub before this one kept no `size` or `end`.
 */
export interface Sent { at: number; by: Actor; text: string; size?: number; end?: string }
export const readSent = (v: unknown): Sent[] => {
  const one = (s: Partial<Sent> | null): boolean => typeof s?.at === 'number' && typeof s.by === 'string' && typeof s.text === 'string'
    && (s.size === undefined || typeof s.size === 'number') && (s.end === undefined || typeof s.end === 'string');
  if (!Array.isArray(v) || !v.every(one)) throw new Error('not a list of sent prompts');
  return v as Sent[];
};

/** What a node tells of a prompt of PROMPT_CAP characters or more besides its beginning: how long it is, and its last END. */
interface Whole { length: number; end: string }
const wholeOf = (v: unknown): Whole | null => {
  const w = v as Partial<Whole> | null | undefined;
  return typeof w?.length === 'number' && Number.isSafeInteger(w.length) && typeof w.end === 'string' ? { length: w.length, end: w.end } : null;
};

/** A node passes on a prompt's first 2000 characters, and of one that long its length and last 200 (node/src/session/signals.ts). */
const PROMPT_CAP = 2000;
const END = 200;
/** One she did not take for this long is not coming any more; of one session the latest so many are kept. */
const KEEP_MS = 24 * 3600_000;
const MOST = 20;
/** How often those past their time are deleted. */
const SWEEP_MS = 60_000;
/** Whose words several prompts that went in as one are: the least trusted sender's. */
const LEAST: readonly Actor[] = ['supervisor', 'system', 'human'];
const coming = (s: Sent): boolean => Date.now() < s.at + KEEP_MS;

/**
 * The line Claude Code puts before and after a long paste, exactly as it writes it (the program's own pattern, 2.1.353). Any
 * other tag is words: what it holds was read too.
 */
const MARK = /<\/?pasted_content id="[0-9a-f]{4}">/g;
/** What may follow the last words of a prompt and is no words: spaces, and the mark that ends a paste. */
const NO_WORDS_AT_END = /(?:\s|<\/pasted_content id="[0-9a-f]{4}">)*$/;
/**
 * A message as Claude Code writes it into a prompt, at its shortest: line ends as new lines, nothing that prints as
 * nothing, no spaces at either end. Whatever it writes longer (a tab as spaces) makes a long prompt nobody's, never somebody's.
 */
const body = (text: string): string => visible(text).replace(/\r\n?/g, '\n').trim();
/**
 * The words alone, one space between each (Claude Code drops what prints as nothing, and marks a long paste), and where in
 * `raw` each of their characters stands.
 */
function words(raw: string): { text: string; at: number[] } {
  const marks = new Map([...raw.matchAll(MARK)].map((m) => [m.index, m[0].length]));
  const at: number[] = [];
  let text = '';
  let space = false;
  for (let i = 0; i < raw.length; i++) {
    const mark = marks.get(i);
    if (mark) { space = true; i += mark - 1; } else if (/\s/.test(raw[i])) space = true;
    else if (visible(raw[i])) {
      if (space && text) { text += ' '; at.push(i); }
      text += raw[i];
      at.push(i);
      space = false;
    }
  }
  return { text, at };
}
const plain = (raw: string): string => words(raw).text;
/** A prompt cut at PROMPT_CAP, without the mark the cut broke off: one that the rest of a mark makes whole. */
function uncut(prompt: string): string {
  const tail = prompt.slice(prompt.lastIndexOf('<'));
  const whole = tail + (tail.startsWith('</') ? '</pasted_content id="0000">' : '<pasted_content id="0000">').slice(tail.length);
  return whole.replace(MARK, '') ? prompt : prompt.slice(0, -tail.length);
}
/** Whether all its words are kept: of a long one, only the first PROMPT_CAP characters are. */
const complete = (s: Sent): boolean => (s.size ?? (s.text.length < PROMPT_CAP ? s.text.length : -1)) === s.text.length;
/**
 * Whether a cut prompt ends with what `s` sent, whose words begin at `r` in `known` (what was passed on of it): then it is
 * exactly as long as up to the end of those words, with only spaces and a paste's closing mark after them, and its last
 * characters are theirs. A word more, anywhere, makes it longer or ends it otherwise.
 */
function endsWith(s: Sent, r: number, known: string, whole: Whole): boolean {
  if (s.size === undefined || s.end === undefined) return false; // kept by an older hub
  const tail = whole.end.replace(NO_WORDS_AT_END, '');
  const ending = (s.size > s.end.length ? '' : known.slice(0, r)) + s.end; // what stands before them, when `end` is all of them
  return whole.length === r + s.size + whole.end.length - tail.length && tail.length > 0 && ending.endsWith(tail);
}

export class SentPrompts {
  private readonly sweeper: NodeJS.Timeout;

  constructor(private readonly state: Pick<FeatureState<Sent[]>, 'get' | 'set' | 'delete' | 'all'>, bus: EventEmitter, private readonly h: { session(id: string): SessionInfo | undefined; standingBy(): boolean; type(s: SessionInfo, text: string): Promise<{ accepted: boolean }> }) {
    bus.on('event', (e: FleetEvent) => { if (e.sessionId && this.hers(e.sessionId, e.nodeId)) this.guarded(() => this.heard(e.sessionId!, e)); });
    bus.on('session.removed', (id: string) => this.guarded(() => this.keep(id, [])));
    this.sweeper = setInterval(() => this.sweep(), SWEEP_MS);
    this.sweeper.unref();
  }

  stop(): void { clearInterval(this.sweeper); }

  /** Types a prompt into a session for `by`, who the credential says it is. */
  async submit(s: SessionInfo, text: string, by: Actor): Promise<{ accepted: boolean }> {
    const takeBack = this.sent(s, text, by); // first: she may take it before her computer has answered
    try { return await this.h.type(s, text); } catch (e) {
      if (e instanceof HttpError && e.unsent) takeBack();
      throw e;
    }
  }

  /**
   * An event's data as the hub records it. A prompt's says who sent it (`sentBy`; null: nobody did through Fleet, or the
   * session is not a supervisor, whose prompts are not told apart). It is this hub's word, whatever the node wrote there.
   * What the node tells of a long prompt's length and end (`whole`) serves this alone, and is not kept.
   */
  signed(nodeId: string, e: NewFleetEvent): NewFleetEvent['data'] {
    if (e.kind !== 'hook.UserPromptSubmit') return e.data;
    const { whole, ...data } = e.data;
    return { ...data, sentBy: e.sessionId && this.hers(e.sessionId, nodeId) ? this.taken(e.sessionId, String(data.prompt ?? ''), wholeOf(whole)) : null };
  }

  private hers(id: string, nodeId: string | null | undefined): boolean {
    const s = this.h.session(id);
    return s?.role === 'supervisor' && s.nodeId === nodeId;
  }

  /** What cannot reach her any more goes: a new process has nothing queued, and the /clear she has just run is no prompt. */
  private heard(id: string, e: FleetEvent): void {
    if (e.kind === 'session.started') this.keep(id, []);
    if (e.kind !== 'hook.SessionStart' || e.data.source !== 'clear') return;
    const all = this.waiting(id).sort((a, b) => a.at - b.at);
    const ran = all.findIndex((s) => /^\/(?:clear|reset|new)\b/.test(plain(s.text)));
    this.keep(id, ran < 0 ? [] : all.slice(ran + 1)); // what was sent behind it still waits for its turn
  }

  /**
   * Keeps that `by` sends these words to her. Call what this returns if they never left. Standing by, the file is the new
   * hub's; at a gate, nothing is kept.
   */
  private sent(s: SessionInfo, text: string, by: Actor): () => void {
    const words = body(text);
    if (s.role !== 'supervisor' || s.state === 'gate' || !plain(words) || this.h.standingBy()) return () => {};
    const sent: Sent = { at: Date.now(), by, text: words.slice(0, PROMPT_CAP), size: words.length, end: words.slice(-END) };
    this.guarded(() => this.keep(s.id, [...this.waiting(s.id), sent]));
    return () => this.guarded(() => {
      const left = this.waiting(s.id);
      const i = left.findIndex((x) => x.at === sent.at && x.by === by && x.text === sent.text);
      if (i >= 0) this.keep(s.id, left.toSpliced(i, 1));
    });
  }

  /**
   * She took this prompt: who sent it, or null when its words are not, every one of them, what somebody sent. Of one the
   * node cut (`whole`), the hub knows the beginning, the end and the length: they must be those of what was sent.
   */
  private taken(id: string, prompt: string, whole: Whole | null): Actor | null {
    return this.guarded(() => {
      const cut = whole ? whole.length > prompt.length : prompt.length >= PROMPT_CAP;
      if (cut && !whole) return null; // an older node: what follows the cut nobody knows
      const known = cut ? uncut(prompt) : prompt;
      const seen = words(known);
      const sent = new Map(this.waiting(id).map((s) => [s, plain(s.text)]));
      // The longest words first, so that one prompt is not taken for two shorter ones; of the same words, the least trusted sender's.
      const left = [...sent.keys()].sort((a, b) => sent.get(b)!.length - sent.get(a)!.length || LEAST.indexOf(a.by) - LEAST.indexOf(b.by));
      const took: Sent[] = [];
      const take = (s: Sent): void => { left.splice(left.indexOf(s), 1); took.push(s); };
      // Prompts that waited for her turn to end may go in as one, one per line.
      for (let o = 0; o < seen.text.length;) {
        const rest = seen.text.slice(o);
        // Of a cut one, the last is the one the cut falls in or follows: it must end the prompt.
        const last = whole && cut ? LEAST.flatMap((by) => left.filter((s) => s.by === by && sent.get(s)!.startsWith(rest))).find((s) => endsWith(s, seen.at[o], known, whole)) : undefined;
        if (last) { take(last); return this.settled(id, left, took); }
        const s = left.find((s) => complete(s) && `${rest} `.startsWith(`${sent.get(s)} `));
        if (!s) return null;
        take(s);
        o += sent.get(s)!.length + 1;
      }
      return cut ? null : this.settled(id, left, took);
    }) ?? null;
  }

  /** She took these: the others still wait, and the prompt is the least trusted sender's. */
  private settled(id: string, left: readonly Sent[], took: readonly Sent[]): Actor | null {
    if (!took.length) return null;
    this.keep(id, left);
    return LEAST.find((by) => took.some((s) => s.by === by)) ?? null;
  }

  private waiting(id: string): Sent[] { return (this.state.get(id) ?? []).filter(coming); }

  private keep(id: string, all: readonly Sent[]): void {
    if (this.h.standingBy()) return;
    if (all.length) this.state.set(id, latest(all)); else this.state.delete(id);
  }

  /** The words are the owner's: past their time they are deleted, not only passed over. */
  private sweep(): void {
    if (!this.h.standingBy()) this.guarded(() => { for (const [id, given] of this.state.all()) if (!given.every(coming)) this.keep(id, this.waiting(id)); });
  }

  /** A file that cannot be read or written loses nobody's prompt: it goes in, with no sender. */
  private guarded<T>(f: () => T): T | undefined {
    try { return f(); } catch (e) { console.error('[fleet-hub] could not keep who sent a prompt:', e instanceof Error ? e.message : e); return undefined; }
  }
}

const latest = (xs: readonly Sent[]): Sent[] => [...xs].sort((a, b) => a.at - b.at).slice(-MOST);
