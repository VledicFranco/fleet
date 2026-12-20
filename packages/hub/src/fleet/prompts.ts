// Who sent a prompt Lysica took (A-17). Claude Code's hook gives the words and never the sender: it also fires when a
// background agent reports back, when another session sends a message and when a scheduled task runs
// (https://code.claude.com/docs/en/hooks, «UserPromptSubmit», read 2026-12-20), and a page can write what those say. So
// the hub keeps each prompt it was given to type, with who asked by their credential, and each message the owner's keys
// sent, until her session takes a prompt of those very words; one nobody sent through Fleet has no sender. What the routes
// were given is on the hub's file (ADR-016; `audit.prompt` has it too): a release replaces the hub while a prompt waits for
// her turn to end. What was typed is not, ever: the keys say nothing of what they answer, and it may be a login code (P-3).
import type { EventEmitter } from 'node:events';
import { visible } from '@fleet/memory';
import type { Actor, FleetEvent, NewFleetEvent, SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { FeatureState } from '../store/index.ts';

export const SENT = 'prompts.sent';
/** A prompt on its way: when it was sent (ms), by whom, its first PROMPT_CAP characters. */
export interface Sent { at: number; by: Actor; text: string }
/** One typed in her terminal: in memory alone, until this time (ms). */
interface Typed extends Sent { until: number }
export const readSent = (v: unknown): Sent[] => {
  if (!Array.isArray(v) || !v.every((s: Partial<Sent> | null) => typeof s?.at === 'number' && typeof s.by === 'string' && typeof s.text === 'string')) throw new Error('not a list of sent prompts');
  return v as Sent[];
};

/** A node passes on a prompt's first 2000 characters (node/src/session/signals.ts). */
const PROMPT_CAP = 2000;
/** What Claude Code may add of its own to what was sent, its marks aside, at most: the new lines around them. */
const ADDED = 100;
/** One she did not take for this long is not coming any more; of one session the latest so many are kept. */
const KEEP_MS = 24 * 3600_000;
const MOST = 20;
/** The same for a typed one: idle, she takes it at once; at work, when her turn ends. */
const TYPED_MS = { idle: 60_000, busy: 3600_000 };
/**
 * One long word and nothing else: a login code, a key, an address. Her terminal may ask for a code while she counts as idle
 * or at work (her turn was interrupted; a command's own screen), so a typed one is not kept (P-3), wherever it was asked for.
 * It costs little: such a message is nobody's, and what she then opens at that address counts as outside text anyway.
 */
const ONE_LONG_WORD = /^[!-~]{24,}$/;
/** How often those past their time are deleted. */
const SWEEP_MS = 60_000;
/** Whose words several prompts that went in as one are: the least trusted sender's. */
const LEAST: readonly Actor[] = ['supervisor', 'system', 'human'];
const coming = (s: Sent | Typed): boolean => Date.now() < ('until' in s ? s.until : s.at + KEEP_MS);

/**
 * The line Claude Code puts before and after a long paste, exactly as it writes it (the program's own pattern, 2.1.353). Any
 * other tag is words: what it holds was read too.
 */
const MARK = /<\/?pasted_content id="[0-9a-f]{4}">/g;
/** The words alone: Claude Code drops what prints as nothing, and marks a long paste. */
const plain = (text: string): string => visible(text).replace(MARK, ' ').replace(/\s+/g, ' ').trim();
/** A prompt cut at PROMPT_CAP, without the mark the cut broke off: one that the rest of a mark makes whole. */
function uncut(prompt: string): string {
  const tail = prompt.slice(prompt.lastIndexOf('<'));
  const whole = tail + (tail.startsWith('</') ? '</pasted_content id="0000">' : '<pasted_content id="0000">').slice(tail.length);
  return whole.replace(MARK, '') ? prompt : prompt.slice(0, -tail.length);
}
/**
 * Whether what was sent goes on as far as a cut prompt does: after a word of the owner's and a page of spaces, nobody knows
 * what follows. A tab counts as four spaces, should Claude Code write it so.
 */
function reaches(prompt: string, sent: readonly Sent[]): boolean {
  const words = sent.map((s) => s.text).join('\n').replace(/\t/g, '    ');
  const known = uncut(prompt).replace(MARK, '');
  const least = known.length - ADDED;
  return words.length >= least && plain(known).length >= plain(words.slice(0, least)).length;
}

export class SentPrompts {
  /** What the owner's keys left in each session's input box, and what they sent from it. */
  private readonly boxes = new Map<string, InputBox>();
  private readonly typedIn = new Map<string, Typed[]>();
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
   * The owner's keys in a session's terminal; `enter`: the last of them sends what the box holds. Followed only while she is
   * idle or at work: in any other state what is on her screen may ask for a login code or a key, and none of it is kept.
   */
  typed(s: SessionInfo, keys: string, enter: boolean): void {
    if (s.role !== 'supervisor') return;
    if (s.state !== 'idle' && s.state !== 'busy') { this.emptied(s.id); return; }
    const box = this.boxes.get(s.id) ?? new InputBox();
    this.boxes.set(s.id, box);
    box.type(enter ? keys.slice(0, -1) : keys);
    if (!enter) return;
    const at = Date.now();
    const text = box.text().slice(0, PROMPT_CAP);
    if (plain(text) && !ONE_LONG_WORD.test(plain(text))) this.inMemory(s.id, [...(this.typedIn.get(s.id) ?? []), { at, by: 'human', text, until: at + TYPED_MS[s.state] }]);
    this.emptied(s.id);
  }

  emptied(id: string): void { this.boxes.delete(id); }

  /**
   * An event's data as the hub records it. A prompt's says who sent it (`sentBy`; null: nobody did through Fleet, or the
   * session is not a supervisor, whose prompts are not told apart). It is this hub's word, whatever the node wrote there.
   */
  signed(nodeId: string, e: NewFleetEvent): NewFleetEvent['data'] {
    if (e.kind !== 'hook.UserPromptSubmit') return e.data;
    return { ...e.data, sentBy: e.sessionId && this.hers(e.sessionId, nodeId) ? this.taken(e.sessionId, String(e.data.prompt ?? '')) : null };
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

  /** Keeps that `by` sends these words to her. Call what this returns if they never left. Standing by, the file is the new hub's. */
  private sent(s: SessionInfo, text: string, by: Actor): () => void {
    const sent: Sent = { at: Date.now(), by, text: text.slice(0, PROMPT_CAP) };
    if (s.role !== 'supervisor' || !plain(sent.text) || this.h.standingBy()) return () => {};
    this.guarded(() => this.keep(s.id, [...this.waiting(s.id), sent]));
    return () => this.guarded(() => {
      const left = this.waiting(s.id);
      const i = left.findIndex((x) => x.at === sent.at && x.by === by && x.text === sent.text);
      if (i >= 0) this.keep(s.id, left.toSpliced(i, 1));
    });
  }

  /** She took this prompt: who sent it, or null when its words are not, every one of them, what somebody sent. */
  private taken(id: string, prompt: string): Actor | null {
    return this.guarded(() => {
      const left = this.waiting(id).sort((a, b) => b.text.length - a.text.length);
      const took: Sent[] = [];
      const cut = prompt.length >= PROMPT_CAP; // only its beginning is known
      // Prompts that waited for her turn to end may go in as one. Of a cut one, the last is known by how it begins: if
      // several begin so, it is the least trusted sender's.
      for (let rest = plain(cut ? uncut(prompt) : prompt); rest;) {
        const begun = cut ? LEAST.flatMap((by) => left.filter((s) => s.by === by && plain(s.text).startsWith(rest))) : [];
        const s = begun[0] ?? left.find((s) => `${rest} `.startsWith(`${plain(s.text)} `));
        if (!s) return null;
        left.splice(left.indexOf(s), 1);
        took.push(s);
        rest = rest.slice(plain(s.text).length).trim();
      }
      if (cut && !reaches(prompt, took)) return null;
      if (took.length) this.keep(id, left);
      return LEAST.find((by) => took.some((s) => s.by === by)) ?? null;
    }) ?? null;
  }

  private waiting(id: string): Array<Sent | Typed> { return [...(this.state.get(id) ?? []), ...(this.typedIn.get(id) ?? [])].filter(coming); }

  /** What still waits for her: the typed in memory, the rest on the file. */
  private keep(id: string, all: ReadonlyArray<Sent | Typed>): void {
    this.inMemory(id, all.filter((s): s is Typed => 'until' in s));
    if (this.h.standingBy()) return;
    const given = all.filter((s) => !('until' in s));
    if (given.length) this.state.set(id, latest(given)); else this.state.delete(id);
  }

  private inMemory(id: string, typed: readonly Typed[]): void {
    if (typed.length) this.typedIn.set(id, latest(typed)); else this.typedIn.delete(id);
  }

  /** The words are the owner's: past their time they are deleted, not only passed over. */
  private sweep(): void {
    for (const [id, typed] of this.typedIn) this.inMemory(id, typed.filter(coming));
    if (!this.h.standingBy()) this.guarded(() => { for (const [id, given] of this.state.all()) if (!given.every(coming)) this.keep(id, this.waiting(id)); });
  }

  /** A file that cannot be read or written loses nobody's prompt: it goes in, with no sender. */
  private guarded<T>(f: () => T): T | undefined {
    try { return f(); } catch (e) { console.error('[fleet-hub] could not keep who sent a prompt:', e instanceof Error ? e.message : e); return undefined; }
  }
}

const latest = <T extends Sent>(xs: readonly T[]): T[] => [...xs].sort((a, b) => a.at - b.at).slice(-MOST);

/** A paste; Enter with Alt; any other escape; one character. */
const KEY = /\u001b\[200~([\s\S]*?)\u001b\[201~|\u001b\r|\u001b(?:\[[\d;]*|O)?[A-Za-z~]?|[\s\S]/gu;

/**
 * What these keys leave in an empty input box: words, pastes, new lines (Ctrl+J; Enter with Alt or after a backslash),
 * deletions, the arrows along them, Ctrl+U (back to the start of the line) and Ctrl+C (all of it). What any other key does
 * (a message called back, a completion, Escape twice) only Claude Code knows: it is passed over, so the text is then not
 * what went in, and nobody is taken for its sender.
 */
export class InputBox {
  private readonly before: string[] = [];
  /** Right of the cursor, its nearest character last. */
  private readonly after: string[] = [];

  type(keys: string): void {
    for (const [key, paste] of keys.matchAll(KEY)) {
      if (paste !== undefined) for (const c of paste) this.before.push(c);
      else if (key === '\r' || key === '\u001b\r') { if (key === '\r' && this.before.at(-1) === '\\') this.before.pop(); this.before.push('\n'); }
      else if (key === '\n') this.before.push('\n');
      else if (key === '\u0003') this.before.length = this.after.length = 0;
      else if (key === '\u0015') while (this.before.pop() !== '\n' && this.before.length && this.before.at(-1) !== '\n'); // at the start of a line, its new line alone
      else if (key === '\u007f' || key === '\b') this.before.pop();
      else if (key === '\u001b[3~') this.after.pop();
      else if (/^\u001b[[O]D$/.test(key)) move(this.before, this.after);
      else if (/^\u001b[[O]C$/.test(key)) move(this.after, this.before);
      else if (key >= ' ' && key[0] !== '\u001b') this.before.push(key);
    }
  }

  text(): string { return this.before.join('') + this.after.toReversed().join(''); }
}

const move = (from: string[], to: string[]): void => { const c = from.pop(); if (c !== undefined) to.push(c); };
