// Who sent a prompt Lysica took (A-17). Claude Code's hook gives the words and never the sender: it also fires when a
// background agent reports back, when another session sends a message and when a scheduled task runs
// (https://code.claude.com/docs/en/hooks, «UserPromptSubmit», read 2026-12-20), and a page can write what those say. So
// the hub keeps each prompt it was given to type, with who asked by their credential (a note of Fleet's own, note.ts, is the hub's:
// `system`; the words `[Fleet]` in it keep it untrusted, rules/supervisor-gate.ts), until her session takes a prompt of
// those very words; any other has no sender, what was typed in her terminal included: keys say neither what they leave in
// her box nor which screen they answer, and the hub keeps none of them (P-3). What the routes were given waits on the hub's
// file (ADR-016), for a release may replace the hub before her turn ends, and her computer may still be linked to the hub
// it replaced (ADR-006): both hubs change it, each in one step the other cannot come between (FeatureState.update), so
// words sent once are somebody's once, on whichever hub she takes them. What was given while her session stood at a gate
// (a login screen) is kept nowhere: it may be a login code.
import type { EventEmitter } from 'node:events';
import { promptMadeOf, promptWords, type Actor, type FleetEvent, type NewFleetEvent, type RpcResults, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { FeatureState } from '../store/index.ts';

export const SENT = 'prompts.sent';
/** The owner's tap on a decision card that a note of Fleet's brings (V-8): ids alone, never a word of the card. */
export interface OwnerAnswer { card: string; option: string }
/** A prompt on its way: when it was sent (ms), by whom, and its words alone, one space between each (`promptWords`, @fleet/protocol). */
export interface Sent { at: number; by: Actor; text: string; answer?: OwnerAnswer; /** The owner's message's own (api/marks.ts): sent again it is still this one. */ mark?: string }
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

/** The whole prompt she took, as the node passed it on; null when only its beginning is known. */
function all(prompt: string, whole: unknown): string | null {
  if (whole === undefined) return prompt.length < PROMPT_CAP ? prompt : null; // a node before `whole`: what followed the cut nobody knows
  return typeof whole === 'string' && whole.startsWith(prompt) ? whole : null;
}

/**
 * Which of what waits are all the words she took, one after another, each once (prompts that waited for her turn to end
 * may go in as one, one per line); null when some of them nobody sent. As words, by the rule the page reads her prompts by
 * too (@fleet/protocol `promptMadeOf`): the longest first, so that one prompt is not taken for two shorter ones; of the
 * same words, the least trusted sender's.
 */
const made = (prompt: string, all: readonly Sent[]): Sent[] | null =>
  promptMadeOf(prompt, all, (s) => s.text, { before: (a, b) => LEAST.indexOf(a.by) - LEAST.indexOf(b.by) });

/** How a prompt is typed: `session.submit`, or `session.note`, a note of Fleet's own, which the node types only into an empty prompt box. */
export type PromptMethod = 'session.submit' | 'session.note';

/** The hub's file, which the hub it replaced, or that replaced it, changes too (ADR-006). */
type File = Pick<FeatureState<Sent[]>, 'update' | 'all'>;

export class SentPrompts {
  private readonly sweeper: NodeJS.Timeout;

  constructor(private readonly file: File, bus: EventEmitter, private readonly h: { session(id: string): SessionInfo | undefined; type(s: SessionInfo, text: string, how: PromptMethod, by: Actor): Promise<RpcResults['session.submit']> }) {
    bus.on('event', (e: FleetEvent) => { if (e.sessionId && this.hers(e.sessionId, e.nodeId)) this.guarded(() => this.heard(e.sessionId!, e)); });
    bus.on('session.removed', (id: string) => this.guarded(() => this.change(id, () => [])));
    this.sweeper = setInterval(() => this.sweep(), SWEEP_MS);
    this.sweeper.unref();
  }

  stop(): void { clearInterval(this.sweeper); }

  /**
   * Types a prompt into a session for `by`, who the credential says it is (the hub itself for a note: `system`, `how` `session.note`). The
   * supervisor's never waits at its computer for its turn behind another prompt of Fleet's (`waits` false: session.submit `wait: false`):
   * whether she may prompt it was judged as she sent it, and the owner may take her grant back meanwhile; refused, sent again, it is judged again.
   */
  async submit(s: SessionInfo, text: string, by: Actor, how: PromptMethod = 'session.submit', answer?: OwnerAnswer): Promise<RpcResults['session.submit']> {
    return this.typing(s, { at: Date.now(), by, text, ...(answer ? { answer } : {}) }, () => this.h.type(s, text, how, by));
  }

  /** The same for a message of the owner's that has a mark, by `type` (api/marks.ts). */
  async marked(s: SessionInfo, text: string, mark: string, type: () => Promise<RpcResults['session.submit']>): Promise<RpcResults['session.submit']> {
    return this.typing(s, { at: Date.now(), by: 'human', text, mark }, type);
  }

  /** It is known by now that this message of the owner's was not typed, so nothing she takes from here on is it. */
  notSent(id: string, mark: string): void {
    if (this.h.session(id)?.role === 'supervisor') this.guarded(() => this.change(id, (all) => all.filter((x) => x.mark !== mark)));
  }

  private async typing(s: SessionInfo, given: Sent, type: () => Promise<RpcResults['session.submit']>): Promise<RpcResults['session.submit']> {
    const takeBack = this.sent(s, given); // first: she may take it before her computer has answered
    try {
      const became = await type();
      // The owner's, given back to them with why, and nothing of theirs waits at her computer: they send them again. The same words from anyone else are not theirs.
      if (given.by === 'human' && became.reason !== undefined && !became.accepted && !became.queued) takeBack();
      return became;
    } catch (e) {
      if (e instanceof HttpError && e.unsent) takeBack();
      throw e;
    }
  }

  /**
   * An event's data as the hub records it. A prompt's says who sent it (`sentBy`; null: nobody did through Fleet, or the
   * session is not a supervisor, whose prompts are not told apart). It is this hub's word, whatever the node wrote there.
   * The whole of a long prompt (`whole`) serves this alone, and is not kept. A note of Fleet's that brings the owner's answer to a
   * decision card, and nothing else with it, is marked with that answer (`ownerAnswer`), which no words can write.
   */
  signed(nodeId: string, e: NewFleetEvent): NewFleetEvent['data'] {
    if (e.kind !== 'hook.UserPromptSubmit') return e.data;
    const { whole, ownerAnswer: _notTheNodes, ...data } = e.data;
    const prompt = all(String(data.prompt ?? ''), whole);
    const took = prompt !== null && e.sessionId && this.hers(e.sessionId, nodeId) ? this.taken(e.sessionId, prompt) : null;
    return { ...data, sentBy: took?.by ?? null, ...(took?.answer ? { ownerAnswer: took.answer } : {}) };
  }

  /** Her session, on the computer it is on. A worker's events and prompts never reach the file, not even to find nothing there. */
  private hers(id: string, nodeId: string | null | undefined): boolean {
    const s = this.h.session(id);
    return s?.role === 'supervisor' && s.nodeId === nodeId;
  }

  /** What cannot reach her any more goes: a new process has nothing queued, and the /clear she has just run is no prompt. */
  private heard(id: string, e: FleetEvent): void {
    if (e.kind === 'session.started') this.change(id, () => []);
    if (e.kind !== 'hook.SessionStart' || e.data.source !== 'clear') return;
    this.change(id, (all) => {
      const ran = all.findIndex((s) => /^\/(?:clear|reset|new)\b/.test(s.text));
      return ran < 0 ? [] : all.slice(ran + 1); // what was sent behind it still waits for its turn
    });
  }

  /** Keeps who sends these words to her. Call what this returns if they never left. At a gate, nothing is kept. */
  private sent(s: SessionInfo, given: Sent): () => void {
    const text = promptWords(given.text);
    if (s.role !== 'supervisor' || s.state === 'gate' || !text) return () => {};
    const sent: Sent = { ...given, text };
    const is = (x: Sent) => (sent.mark ? x.mark === sent.mark : x.at === sent.at && x.by === sent.by && x.text === sent.text);
    this.guarded(() => this.change(s.id, (all) => (sent.mark && all.some(is) ? all : [...all, sent])));
    return () => this.guarded(() => this.change(s.id, (all) => {
      const i = all.findIndex(is);
      return all.filter((_, j) => j !== i);
    }));
  }

  /** She took this whole prompt: who sent it (null when its words are not, every one of them, what somebody sent), and the owner's answer it is, if it is that alone. */
  private taken(id: string, prompt: string): { by: Actor | null; answer?: OwnerAnswer } | null {
    return this.guarded(() => {
      let by = null as Actor | null;
      let answer: OwnerAnswer | undefined;
      this.change(id, (all) => {
        const took = made(prompt, all);
        by = LEAST.find((x) => took?.some((s) => s.by === x)) ?? null;
        answer = took?.length === 1 && by === 'system' ? took[0].answer : undefined;
        return took ? all.filter((s) => !took.includes(s)) : all;
      });
      return { by, answer }; // only once what she took is no longer waiting
    }) ?? null;
  }

  /**
   * Changes what waits for her (`f` gets it in the order it was sent, without what is past its time), in one step the
   * other hub cannot come between; the latest `MOST` are kept.
   */
  private change(id: string, f: (all: Sent[]) => readonly Sent[]): void {
    this.file.update(id, (given) => {
      const all = f((given ?? []).filter(coming)).slice(-MOST);
      return all.length ? all : null;
    });
  }

  /** The words are the owner's: past their time they are deleted, not only passed over. */
  private sweep(): void {
    this.guarded(() => { for (const [id, given] of this.file.all()) if (!given.every(coming)) this.change(id, (all) => all); });
  }

  /** A file that cannot be read or written loses nobody's prompt: it goes in, with no sender. */
  private guarded<T>(f: () => T): T | undefined {
    try { return f(); } catch (e) { console.error('[fleet-hub] could not keep who sent a prompt:', e instanceof Error ? e.message : e); return undefined; }
  }
}
