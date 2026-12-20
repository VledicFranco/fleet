// What is new, on its way to the hub: gathered, and handed over at most once a second and in parts of a bounded size,
// since the hub half has no timer of its own and writes to disk each time. The first after a pause goes at once.
import type { Change, ChatNews, News, PersonNews, Reacted, Said, Same } from '../wire.ts';

export interface Clock { now(): number; /** Runs `fn` after `ms`; returns how to call it off. */ later(ms: number, fn: () => void): () => void }

const EVERY_MS = 1000;
/** What comes in one burst goes in one batch. */
const GATHER_MS = 25;
/** With nothing new it still speaks up this often, so that the hub forgets what is too old. */
const QUIET_MS = 30 * 60_000;
const MOST = { messages: 200, other: 500 };

const keyOf = (m: { chat: string; id: string }): string => `${m.chat} ${m.id}`;
/** A message's id is its writer's to choose: somebody else's with the same one is another message. */
const writtenBy = (m: Said): string => `${keyOf(m)} ${m.mine ? '' : (m.by ?? m.chat)}`;
/** Takes up to `n` from the front of a map. */
function take<T>(from: Map<string, T>, n: number): T[] {
  const out: T[] = [];
  for (const [k, v] of from) { if (out.length === n) break; out.push(v); from.delete(k); }
  return out;
}

export class Outbox {
  private readonly cleared = new Set<string>();
  private readonly chats = new Map<string, ChatNews>();
  private readonly people = new Map<string, PersonNews>();
  private readonly same = new Map<string, Same>();
  private readonly messages = new Map<string, Said>();
  private readonly reactions = new Map<string, Reacted>();
  private readonly changes = new Map<string, Change>();
  private whole = false;
  private sentAt = -Infinity;
  private cancel: (() => void) | null = null;
  private due = Infinity;

  private readonly clock: Clock;
  private readonly send: (news: News) => void;
  constructor(clock: Clock, send: (news: News) => void) { this.clock = clock; this.send = send; this.plan(QUIET_MS); }

  chat(c: ChatNews): void { this.chats.set(c.id, { ...this.chats.get(c.id), ...c }); this.soon(); }
  person(p: PersonNews): void { this.people.set(p.id, { ...this.people.get(p.id), ...p }); this.soon(); }
  pair(s: Same): void { this.same.set(s.lid, s); this.soon(); }
  message(m: Said): void { this.messages.set(writtenBy(m), m); this.soon(); }
  reaction(r: Reacted): void { this.reactions.set(keyOf(r), r); this.soon(); }
  /** Only the last word about a message counts, and each author's apart: the hub tells whose may stand. */
  change(c: Change): void { this.changes.set(`${keyOf(c)} ${c.by}`, c); this.soon(); }
  clear(chat: string): void {
    for (const waiting of [this.messages, this.reactions, this.changes]) for (const [k, m] of waiting) if (m.chat === chat) waiting.delete(k);
    this.cleared.add(chat);
    this.soon();
  }
  /** All WhatsApp had for this device has been given: said once everything before it has gone. */
  allIn(): void { this.whole = true; this.soon(); }

  /** Everything that waits, now: the device is about to stop. */
  flush(): void { while (this.waits()) this.batch(); }
  close(): void { this.cancel?.(); this.cancel = null; this.due = Infinity; }

  private waits(): boolean {
    return this.whole || [this.cleared, this.chats, this.people, this.same, this.messages, this.reactions, this.changes].some((x) => x.size > 0);
  }
  private soon(): void { this.plan(Math.max(GATHER_MS, this.sentAt + EVERY_MS - this.clock.now())); }
  private plan(ms: number): void {
    const at = this.clock.now() + ms;
    if (at >= this.due) return;
    this.cancel?.();
    this.due = at;
    this.cancel = this.clock.later(ms, () => {
      this.cancel = null;
      this.due = Infinity;
      this.batch();
      if (this.waits()) this.soon(); else this.plan(QUIET_MS);
    });
  }

  private batch(): void {
    const news: News = {
      cleared: [...this.cleared], chats: take(this.chats, MOST.other), people: take(this.people, MOST.other), same: take(this.same, MOST.other),
      messages: take(this.messages, MOST.messages), reactions: [], changes: [],
    };
    this.cleared.clear();
    // What is about a message goes after it, never before.
    if (!this.messages.size) { news.reactions = take(this.reactions, MOST.other); news.changes = take(this.changes, MOST.other); }
    if (this.whole) { this.whole = false; if (this.waits()) this.whole = true; else news.whole = true; }
    this.sentAt = this.clock.now();
    this.send(news);
  }
}
