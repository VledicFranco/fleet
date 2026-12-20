// Who sent a prompt Lysica took (A-17). Claude Code's hook gives the words and never the sender: it also fires when a
// background agent reports back, when another session sends a message and when a scheduled task runs
// (https://code.claude.com/docs/en/hooks, «UserPromptSubmit», read 2026-12-20), and a page can write what those say. So
// the hub keeps each prompt it was given to type, with who asked by their credential, and each message the owner's keys
// sent, until her session takes a prompt of those very words; one nobody sent through Fleet has no sender. Kept on the
// hub's file (ADR-016): a release replaces the hub while a prompt waits for her turn to end.
import type { EventEmitter } from 'node:events';
import { visible } from '@fleet/memory';
import type { Actor, NewFleetEvent, SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { FeatureState } from '../store/index.ts';

export const SENT = 'prompts.sent';
/** A prompt on its way: when it was sent (ms), by whom, its first PROMPT_CAP characters. */
export interface Sent { at: number; by: Actor; text: string }
export const readSent = (v: unknown): Sent[] => {
  if (!Array.isArray(v) || !v.every((s: Partial<Sent> | null) => typeof s?.at === 'number' && typeof s.by === 'string' && typeof s.text === 'string')) throw new Error('not a list of sent prompts');
  return v as Sent[];
};

/** A node passes on a prompt's first 2000 characters (node/src/session/signals.ts). */
const PROMPT_CAP = 2000;
/** What the marks Claude Code puts around a paste take of them, at most. */
const MARKS = 100;
/** One she did not take for this long is not coming any more; of one session the latest so many are kept. */
const KEEP_MS = 24 * 3600_000;
const MOST = 20;
/** Whose words several prompts that went in as one are: the least trusted sender's. */
const LEAST: readonly Actor[] = ['supervisor', 'system', 'human'];

/** The words alone: Claude Code drops what prints as nothing, and puts a long paste between two marks of its own. */
const plain = (text: string): string => visible(text).replace(/<\/?pasted_content\b[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

export class SentPrompts {
  /** What the owner's keys left in each session's input box. */
  private readonly boxes = new Map<string, InputBox>();

  constructor(private readonly state: Pick<FeatureState<Sent[]>, 'get' | 'set' | 'delete'>, bus: EventEmitter, private readonly h: { session(id: string): SessionInfo | undefined; standingBy(): boolean; type(s: SessionInfo, text: string): Promise<{ accepted: boolean }> }) {
    bus.on('session.removed', (id: string) => { if (!h.standingBy()) this.guarded(() => this.state.delete(id)); });
  }

  /** Types a prompt into a session for `by`, who the credential says it is. */
  async submit(s: SessionInfo, text: string, by: Actor): Promise<{ accepted: boolean }> {
    const takeBack = this.sent(s, text, by); // first: she may take it before her computer has answered
    try { return await this.h.type(s, text); } catch (e) {
      if (e instanceof HttpError && e.unsent) takeBack();
      throw e;
    }
  }

  /** The owner's keys in a session's terminal; `enter`: the last of them sends what the box holds. */
  typed(s: SessionInfo, keys: string, enter: boolean): void {
    if (s.role !== 'supervisor') return;
    const box = this.boxes.get(s.id) ?? new InputBox();
    this.boxes.set(s.id, box);
    box.type(enter ? keys.slice(0, -1) : keys);
    if (!enter) return;
    this.sent(s, box.text(), 'human');
    this.emptied(s.id);
  }

  emptied(id: string): void { this.boxes.delete(id); }

  /**
   * An event's data as the hub records it. A prompt's says who sent it (`sentBy`; null: nobody did through Fleet, or the
   * session is not a supervisor, whose prompts are not told apart). It is this hub's word, whatever the node wrote there.
   */
  signed(nodeId: string, e: NewFleetEvent): NewFleetEvent['data'] {
    if (e.kind !== 'hook.UserPromptSubmit') return e.data;
    const s = e.sessionId ? this.h.session(e.sessionId) : undefined;
    const hers = s?.role === 'supervisor' && s.nodeId === nodeId;
    return { ...e.data, sentBy: hers ? this.taken(s.id, String(e.data.prompt ?? '')) : null };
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
      const by = new Set<Actor>();
      if (prompt.length >= PROMPT_CAP) {
        // Only its beginning is known. It must be the beginning of one that was sent, and all of it that fits: after a
        // word of the owner's and a page of spaces, nobody knows what follows.
        const known = plain(prompt.replace(/<\/?(?:pasted_content\b[^>]*|[a-z_]*)$/, '')); // a mark cut in two goes too
        const i = left.findIndex((s) => plain(s.text).startsWith(known) && known.length >= plain(s.text.slice(0, PROMPT_CAP - MARKS)).length);
        if (i < 0) return null;
        by.add(left.splice(i, 1)[0].by);
      } else {
        // Prompts that waited for her turn to end may go in as one.
        for (let rest = plain(prompt); rest;) {
          const i = left.findIndex((s) => `${rest} `.startsWith(`${plain(s.text)} `));
          if (i < 0) return null;
          const [s] = left.splice(i, 1);
          by.add(s.by);
          rest = rest.slice(plain(s.text).length).trim();
        }
      }
      if (by.size && !this.h.standingBy()) this.keep(id, left);
      return LEAST.find((a) => by.has(a)) ?? null;
    }) ?? null;
  }

  private waiting(id: string): Sent[] { return (this.state.get(id) ?? []).filter((s) => Date.now() - s.at < KEEP_MS); }

  private keep(id: string, all: Sent[]): void {
    if (all.length) this.state.set(id, all.sort((a, b) => a.at - b.at).slice(-MOST)); else this.state.delete(id);
  }

  /** A file that cannot be read or written loses nobody's prompt: it goes in, with no sender. */
  private guarded<T>(f: () => T): T | undefined {
    try { return f(); } catch (e) { console.error('[fleet-hub] could not keep who sent a prompt:', e instanceof Error ? e.message : e); return undefined; }
  }
}

/** A paste; Enter with Alt; any other escape; one character. */
const KEY = /\u001b\[200~([\s\S]*?)\u001b\[201~|\u001b\r|\u001b(?:\[[\d;]*|O)?[A-Za-z~]?|[\s\S]/gu;

/**
 * What these keys leave in an empty input box: words, pastes, new lines (Enter with Alt or after a backslash), deletions
 * and the arrows along them. What any other key does (a message called back, a completion) only Claude Code knows: it is
 * passed over, so the text is then not what went in, and nobody is taken for its sender.
 */
export class InputBox {
  private readonly before: string[] = [];
  /** Right of the cursor, its nearest character last. */
  private readonly after: string[] = [];

  type(keys: string): void {
    for (const [key, paste] of keys.matchAll(KEY)) {
      if (paste !== undefined) for (const c of paste) this.before.push(c);
      else if (key === '\r' || key === '\u001b\r') { if (key === '\r' && this.before.at(-1) === '\\') this.before.pop(); this.before.push('\n'); }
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
