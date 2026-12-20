// What the linked device hears, turned into news for the hub: the library's events in, the outbox out. It knows the few
// shapes it needs of them, tolerant of the rest, and asks WhatsApp for one thing only: the name of a group the owner was
// named in, when no event gave it.
import type { Me } from '../wire.ts';
import { bare, isGroup, isList, pair } from './ids.ts';
import type { Clock, Outbox } from './outbox.ts';
import { cut, MAX_TEXT, number, read, wordsOf, writer, type Key, type Raw, type Reaction, type Seconds } from './read.ts';

type Text = string | null;
export interface RawChat { id?: Text; name?: Text; archived?: boolean | null; muteEndTime?: Seconds; lidJid?: Text; pnJid?: Text }
/** `name`: as the owner saved them, or their `username` when the owner did not. */
export interface RawPerson { id?: string; lid?: string; phoneNumber?: string; name?: string; username?: string; notify?: string; verifiedName?: string }
export interface RawHistory { contacts: readonly RawPerson[]; messages: readonly Raw[]; lidPnMappings?: ReadonlyArray<{ lid: string; pn: string }> }
export interface Heard {
  history(h: RawHistory): void;
  messages(all: readonly Raw[]): void;
  /** Of an edit, `messageTimestamp` is when it was edited. */
  updates(all: ReadonlyArray<{ key: Key; update: { message?: object | null; messageStubType?: number | null; messageTimestamp?: Seconds } }>): void;
  deleted(d: { keys: readonly Key[] } | { jid: string }): void;
  reactions(all: ReadonlyArray<{ key: Key; reaction: Reaction }>): void;
  chats(all: readonly RawChat[]): void;
  gone(chats: readonly string[]): void;
  people(all: readonly RawPerson[]): void;
  same(lid: string, phone: string): void;
  groups(all: ReadonlyArray<{ id?: string; subject?: string }>): void;
}

const KEEP_MS = 7 * 86_400_000;
const FOREVER = 8.64e15;
const REVOKED = 1;
const MAX_NAME = 120;
/** Names of groups asked for in an hour. */
const SUBJECTS_AN_HOUR = 30;
const HOUR_MS = 3_600_000;

/** Until when a chat is silent, in milliseconds; null: it is not. History says seconds, the settings milliseconds, and -1 for ever. */
export function mutedUntil(v: Seconds): number | null {
  const n = number(v);
  if (!Number.isFinite(n) || n === 0) return null;
  if (n < 0) return FOREVER;
  return Math.min(FOREVER, Math.round(n < 1e11 ? n * 1000 : n));
}

/** Where the owner's phone shows it: what came by a list, in the direct chat with whoever sent it. What the owner sent to one is nobody's answer. */
const placed = (key: Key): Key => (isList(key.remoteJid) && !key.fromMe ? { ...key, remoteJid: key.participant, remoteJidAlt: key.participantAlt, participant: null, participantAlt: null } : key);

export interface EarOptions {
  clock: Clock;
  me(): Me | null;
  /** The library's: a message out of its wrappers (one that disappears, is seen once, has a caption). */
  open(message: object | null | undefined): object | null | undefined;
  /** Asks WhatsApp for a group's name. */
  subject(group: string): Promise<string | null>;
}

export class Ear implements Heard {
  /** Groups whose name was given, or asked for, since this process began. */
  private readonly named = new Set<string>();
  private readonly toName: string[] = [];
  private asking = false;
  private asked: number[] = [];

  private readonly out: Outbox;
  private readonly o: EarOptions;
  constructor(out: Outbox, o: EarOptions) { this.out = out; this.o = o; }

  history(h: RawHistory): void {
    for (const m of h.lidPnMappings ?? []) this.same(m.lid, m.pn);
    // A name there may be one they chose. Those the owner saved come as contacts.
    this.people(h.contacts.map((c) => ({ ...c, name: undefined })));
    this.messages(h.messages);
  }

  messages(all: readonly Raw[]): void {
    const now = this.o.clock.now();
    for (const r of all) {
      const raw = { ...r, key: placed(r.key) }, { key } = raw;
      const m = read(raw, this.o.open(raw.message), this.o.me(), now);
      if (!m || m.at < now - KEEP_MS) continue;
      this.same(key.remoteJid, key.remoteJidAlt);
      this.same(key.participant, key.participantAlt);
      const who = m.mine ? null : writer(key, raw.participant), own = raw.pushName || raw.verifiedBizName;
      if (who && own) this.out.person({ id: who, own: cut(own, MAX_NAME) });
      this.out.message(m);
      if (m.toMe && isGroup(m.chat)) this.name(m.chat);
    }
  }

  updates(all: Parameters<Heard['updates']>[0]): void {
    for (const { key: k, update } of all) {
      const key = placed(k);
      const chat = bare(key.remoteJid), by = key.fromMe ? null : writer(key);
      if (!chat || !key.id || (!key.fromMe && !by)) continue;
      if (update.message === null && update.messageStubType === REVOKED) this.out.change({ chat, id: key.id, by, text: null });
      const content = update.message ? this.o.open(update.message) ?? {} : {}, text = wordsOf(content as Record<string, unknown>);
      if (!text) continue;
      const at = this.o.clock.now(), m = isGroup(chat) ? read({ key, messageTimestamp: update.messageTimestamp ?? at / 1000 }, content, this.o.me(), at) : null;
      this.out.change({ chat, id: key.id, by, text: cut(text, MAX_TEXT), ...(m?.toMe ? { now: m } : {}) });
      if (m?.toMe) { this.same(key.participant, key.participantAlt); this.name(chat); }
    }
  }

  /** The owner deleted them, on the phone. */
  deleted(d: Parameters<Heard['deleted']>[0]): void {
    if ('jid' in d) { this.gone([d.jid]); return; }
    for (const key of d.keys) { const chat = bare(key.remoteJid); if (chat && key.id) this.out.change({ chat, id: key.id, by: null, text: null }); }
  }

  reactions(all: Parameters<Heard['reactions']>[0]): void {
    for (const { key, reaction } of all) {
      const chat = bare(key.remoteJid);
      if (chat && key.id && reaction.key?.fromMe) this.out.reaction({ chat, id: key.id, on: Boolean(reaction.text) });
    }
  }

  chats(all: readonly RawChat[]): void {
    for (const c of all) {
      const id = bare(c.id);
      if (!id) continue;
      this.same(c.id, c.lidJid);
      this.same(c.id, c.pnJid);
      const name = isGroup(id) && c.name ? cut(c.name, MAX_NAME) : undefined;
      if (name) this.named.add(id);
      const news = {
        ...(name ? { name } : {}), ...(typeof c.archived === 'boolean' ? { archived: c.archived } : {}),
        ...(c.muteEndTime === undefined ? {} : { mutedUntil: mutedUntil(c.muteEndTime) }),
      };
      if (Object.keys(news).length) this.out.chat({ id, ...news });
    }
  }

  gone(chats: readonly string[]): void { for (const c of chats) { const id = bare(c); if (id) this.out.clear(id); } }

  people(all: readonly RawPerson[]): void {
    for (const p of all) {
      const id = bare(p.id);
      if (!id || isGroup(id)) continue;
      this.same(p.id, p.lid);
      this.same(p.id, p.phoneNumber);
      this.same(p.lid, p.phoneNumber);
      const saved = p.name === p.username ? undefined : p.name, own = p.notify || p.verifiedName;
      if (saved || own) this.out.person({ id, ...(saved ? { saved: cut(saved, MAX_NAME) } : {}), ...(own ? { own: cut(own, MAX_NAME) } : {}) });
    }
  }

  same(a: string | null | undefined, b: string | null | undefined): void { const s = pair(a, b, this.o.me()); if (s) this.out.pair(s); }

  groups(all: Parameters<Heard['groups']>[0]): void {
    for (const g of all) { const id = bare(g.id); if (id && g.subject) { this.named.add(id); this.out.chat({ id, name: cut(g.subject, MAX_NAME) }); } }
  }

  /** One at a time, each once, and so many an hour: a hundred questions at once are not what a person's device asks. */
  private name(group: string): void {
    if (this.named.has(group)) return;
    this.named.add(group);
    this.toName.push(group);
    void this.ask();
  }

  private async ask(): Promise<void> {
    if (this.asking) return;
    this.asking = true;
    try {
      for (let group = this.toName.shift(); group; group = this.toName.shift()) {
        const now = this.o.clock.now();
        this.asked = this.asked.filter((t) => t > now - HOUR_MS);
        // Asked for again with the next message that names the owner there.
        if (this.asked.length >= SUBJECTS_AN_HOUR) { this.named.delete(group); continue; }
        this.asked.push(now);
        const subject = await this.o.subject(group).catch(() => null);
        if (subject) this.out.chat({ id: group, name: cut(subject, MAX_NAME) });
      }
    } finally { this.asking = false; }
  }
}
