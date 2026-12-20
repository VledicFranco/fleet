// Who sent a prompt Lysica took (A-17). Claude Code's hook gives the words and never the sender: it also fires when a
// background agent reports back, when another session sends a message and when a scheduled task runs
// (https://code.claude.com/docs/en/hooks, «UserPromptSubmit», read 2026-12-20), and a page can write what those say. So
// the hub keeps each prompt it was given to type, with who asked by their credential, until her session takes a prompt of
// those very words; any other has no sender, what was typed in her terminal included: keys say neither what they leave in
// her box nor which screen they answer, and the hub keeps none of them (P-3). What the routes were given waits on the hub's
// file (ADR-016), for a release may replace the hub before her turn ends; a hub on standby, replaced, neither reads nor
// changes that file (ADR-006): a prompt she takes while her computer is still linked to it has no sender, and stays for
// the hub that took over. What was given while her session stood at a gate (a login screen) is kept nowhere: it may be a
// login code.
import type { EventEmitter } from 'node:events';
import { visible } from '@fleet/memory';
import type { Actor, FleetEvent, NewFleetEvent, SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { FeatureState } from '../store/index.ts';

export const SENT = 'prompts.sent';
/** A prompt on its way: when it was sent (ms), by whom, and its words alone, one space between each (`plain`). */
export interface Sent { at: number; by: Actor; text: string }
export const readSent = (v: unknown): Sent[] => {
  const one = (s: Partial<Sent> | null): boolean => typeof s?.at === 'number' && typeof s.by === 'string' && typeof s.text === 'string';
  if (!Array.isArray(v) || !v.every(one)) throw new Error('not a list of sent prompts');
  return v as Sent[];
};

/**
 * A node passes on a prompt's first 2000 characters, and of a supervisor's that long the whole of it as `whole` (to a hub
 * whose welcome says `digest`), which the hub reads here and keeps nowhere (node/src/session/signals.ts). A node before
 * that passed on the beginning alone.
 */
const PROMPT_CAP = 2000;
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
/** The words alone, one space between each: Claude Code drops what prints as nothing, and marks a long paste. */
const plain = (raw: string): string => visible(raw.replace(MARK, ' ')).split(/\s+/).filter(Boolean).join(' ');
/** The whole prompt she took, as the node passed it on; null when only its beginning is known. */
function all(prompt: string, whole: unknown): string | null {
  if (whole === undefined) return prompt.length < PROMPT_CAP ? prompt : null; // a node before `whole`: what followed the cut nobody knows
  return typeof whole === 'string' && whole.startsWith(prompt) ? whole : null;
}

type File = Pick<FeatureState<Sent[]>, 'get' | 'set' | 'delete' | 'all'>;

export class SentPrompts {
  private readonly sweeper: NodeJS.Timeout;

  constructor(private readonly state: File, bus: EventEmitter, private readonly h: { session(id: string): SessionInfo | undefined; standingBy(): boolean; type(s: SessionInfo, text: string): Promise<{ accepted: boolean }> }) {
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
   * The whole of a long prompt (`whole`) serves this alone, and is not kept.
   */
  signed(nodeId: string, e: NewFleetEvent): NewFleetEvent['data'] {
    if (e.kind !== 'hook.UserPromptSubmit') return e.data;
    const { whole, ...data } = e.data;
    const prompt = all(String(data.prompt ?? ''), whole);
    return { ...data, sentBy: prompt !== null && e.sessionId && this.hers(e.sessionId, nodeId) ? this.taken(e.sessionId, prompt) : null };
  }

  /** Her session, on the computer it is on. A worker's events and prompts never reach the file, not even to find nothing there. */
  private hers(id: string, nodeId: string | null | undefined): boolean {
    const s = this.h.session(id);
    return s?.role === 'supervisor' && s.nodeId === nodeId;
  }

  /** What cannot reach her any more goes: a new process has nothing queued, and the /clear she has just run is no prompt. */
  private heard(id: string, e: FleetEvent): void {
    if (e.kind === 'session.started') this.keep(id, []);
    if (e.kind !== 'hook.SessionStart' || e.data.source !== 'clear') return;
    const all = this.waiting(id);
    const ran = all.findIndex((s) => /^\/(?:clear|reset|new)\b/.test(s.text));
    this.keep(id, ran < 0 ? [] : all.slice(ran + 1)); // what was sent behind it still waits for its turn
  }

  /** Keeps that `by` sends these words to her. Call what this returns if they never left. At a gate, nothing is kept. */
  private sent(s: SessionInfo, text: string, by: Actor): () => void {
    const words = plain(text);
    if (s.role !== 'supervisor' || s.state === 'gate' || !words) return () => {};
    const sent: Sent = { at: Date.now(), by, text: words };
    this.guarded(() => this.keep(s.id, [...this.waiting(s.id), sent]));
    return () => this.guarded(() => {
      const left = this.waiting(s.id);
      const i = left.findIndex((x) => x.at === sent.at && x.by === sent.by && x.text === sent.text);
      if (i >= 0) this.keep(s.id, left.toSpliced(i, 1));
    });
  }

  /** She took this whole prompt: who sent it, or null when its words are not, every one of them, what somebody sent. */
  private taken(id: string, prompt: string): Actor | null {
    return this.guarded(() => {
      const seen = plain(prompt);
      const all = this.waiting(id);
      // The longest words first, so that one prompt is not taken for two shorter ones; of the same words, the least trusted sender's.
      const left = all.toSorted((a, b) => b.text.length - a.text.length || LEAST.indexOf(a.by) - LEAST.indexOf(b.by));
      const took: Sent[] = [];
      // Prompts that waited for her turn to end may go in as one, one per line.
      for (let o = 0; o < seen.length;) {
        const rest = `${seen.slice(o)} `;
        const s = left.find((x) => rest.startsWith(`${x.text} `));
        if (!s) return null;
        left.splice(left.indexOf(s), 1);
        took.push(s);
        o += s.text.length + 1;
      }
      this.keep(id, all.filter((s) => !took.includes(s)));
      return LEAST.find((by) => took.some((s) => s.by === by)) ?? null;
    }) ?? null;
  }

  /**
   * The hub's file, or null while this hub stands by: the file is then the hub's that replaced it (ADR-006), and this one
   * neither reads it (what it would match there, it could not take) nor changes it.
   */
  private get file(): File | null { return this.h.standingBy() ? null : this.state; }

  /** What waits for her, in the order it was sent. */
  private waiting(id: string): Sent[] { return (this.file?.get(id) ?? []).filter(coming); }

  private keep(id: string, all: readonly Sent[]): void {
    if (all.length) this.file?.set(id, all.slice(-MOST)); else this.file?.delete(id);
  }

  /** The words are the owner's: past their time they are deleted, not only passed over. */
  private sweep(): void {
    this.guarded(() => { for (const [id, given] of this.file?.all() ?? []) if (!given.every(coming)) this.keep(id, given.filter(coming)); });
  }

  /** A file that cannot be read or written loses nobody's prompt: it goes in, with no sender. */
  private guarded<T>(f: () => T): T | undefined {
    try { return f(); } catch (e) { console.error('[fleet-hub] could not keep who sent a prompt:', e instanceof Error ? e.message : e); return undefined; }
  }
}
