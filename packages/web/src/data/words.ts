// What Claude writes in the workers' running turns, as the hub tells it (ADR-043): beside the fleet's state and not in it, so that only the page that shows it is drawn again. Whether
// a message still stands is the conversation's to say, from its events (session/turns.ts): one whose turn is over is kept here until the next prompt, for the event that brings the
// answer has only its beginning, and the session, which has all of it, comes a moment later. So is a long one that was filed, of which its event keeps the beginning alone: what is read does not shrink.
import type { HubToBrowser, Words } from '@fleet/protocol';
import { WORDS_KEPT, withMore } from '@fleet/protocol/browser';

/** `before`: from before the link to the hub was cut, and the hub has not said it again since: where an event has it by now, that is right about its place (session/turns.ts). */
export type WordsHere = Words & { before?: true };
const NONE: readonly WordsHere[] = [];
/** Of one turn, with the long ones that were filed: about as many as a computer files (node session/words.ts). */
const OF_A_TURN = 100;

export class WordsChannel {
  private readonly said = new Map<string, readonly WordsHere[]>();
  private readonly listeners = new Set<() => void>();

  /** Of a session, the oldest first: the same list until one of its own changes. */
  of(sessionId: string): readonly WordsHere[] { return this.said.get(sessionId) ?? NONE; }
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };

  /** Every message of the hub's, once the page's state has it. What it had while the hub was away stays: the hub says the same again, and events say what ended. */
  heard(m: HubToBrowser): void {
    if (m.t === 'words') this.each(m.said.map((s) => [s.sessionId, withMore(this.of(s.sessionId), s.said, OF_A_TURN)]));
    else if (m.t === 'event' && m.event.sessionId && m.event.kind === 'hook.UserPromptSubmit') { if (m.event.data.aside !== true) this.each([[m.event.sessionId, NONE]]); } else if (m.t === 'event' && m.event.sessionId && m.event.kind === WORDS_KEPT && m.event.data.cut !== true) this.each([[m.event.sessionId, this.of(m.event.sessionId).filter((w) => w.id !== m.event.data.id)]]);
    else if (m.t === 'session.removed') this.each([[m.sessionId, NONE]]);
    else if (m.t === 'fleet') { const there = new Set(m.sessions.map((s) => s.id)); this.each([...this.said].map(([id, had]) => [id, !there.has(id) ? NONE : had.every((w) => w.before) ? had : had.map((w) => ({ ...w, before: true }))])); }
  }

  /** The owner is logged out, or the page is over. */
  clear(): void { this.each([...this.said.keys()].map((id) => [id, NONE])); }

  private each(now: Array<[string, readonly WordsHere[]]>): void {
    let news = false;
    for (const [id, said] of now) {
      const had = this.of(id);
      if (said === had || said.length + had.length === 0) continue;
      news = true;
      if (said.length) this.said.set(id, said); else this.said.delete(id);
    }
    if (news) for (const fn of [...this.listeners]) fn();
  }
}
