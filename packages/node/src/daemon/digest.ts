// Asks the hub what Lysica must know as Claude Code starts her conversation (A-17). Her first prompt waits for the
// answer, so it is asked only of a hub that said it answers, on a link that is up, for a supervisor session, and waited
// for a moment at most: without one she starts as she always did, and has a tool to ask with.
import { sessionStartAnswer, startOf } from '@fleet/claude';
import type { DigestAsk, HubToNode, SessionRole } from '@fleet/protocol';

/** The longest her start is held up. Under the relay's 3 s and the hook's 5 s (packages/claude). */
export const DIGEST_WAIT_MS = 1500;

type Answer = (text: string | null) => void;

export interface DigestHost {
  role: (sessionId: string) => SessionRole | undefined;
  /** Sends what the hub must have heard before the question, then the question. */
  send: (ask: DigestAsk) => void;
}

export class DigestDesk {
  /** The hub on the current link said it answers. */
  private answering = false;
  private lastId = 0;
  private readonly waiting = new Map<number, Answer>();

  constructor(private readonly host: DigestHost, private readonly waitMs: number = DIGEST_WAIT_MS) {}

  /** A hub's message: its welcome says whether it answers (an older one does not say), its answer settles a question. */
  heard(m: HubToNode): void {
    if (m.t === 'welcome') this.answering = m.digest === true;
    else if (m.t === 'digest') {
      const give = this.waiting.get(m.id);
      if (give) give(m.text);
      else if (m.text !== null) console.error(`[fleet-node] the hub's digest came too late (waited ${this.waitMs} ms): the commander started without it`);
    }
  }

  /** The hub on the current link said it answers: it is A-17's, which also reads a long prompt's `whole`. */
  get answers(): boolean { return this.answering; }

  /** The link is gone: nothing asked on it is answered. */
  unlinked(): void {
    this.answering = false;
    for (const give of [...this.waiting.values()]) give(null);
  }

  /** The answer to the hook that starts this conversation, or null: not hers, no hub that answers, nothing to say, or too late. */
  async forStart(sessionId: string, hook: Record<string, unknown>): Promise<object | null> {
    const text = await this.ask(sessionId, hook);
    return text === null ? null : sessionStartAnswer(text);
  }

  private ask(sessionId: string, hook: Record<string, unknown>): Promise<string | null> {
    const start = startOf(hook);
    if (!start || !this.answering || this.host.role(sessionId) !== 'supervisor') return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = ++this.lastId;
      const give: Answer = (text) => { clearTimeout(timer); this.waiting.delete(id); resolve(text); };
      const timer = setTimeout(() => give(null), this.waitMs);
      this.waiting.set(id, give);
      this.host.send({ t: 'digest.ask', id, sessionId, ...start });
    });
  }
}
