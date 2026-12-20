// Who is who and what was said lately, pure: news goes in, and the chat every chat plugin draws from comes out
// (@fleet/plugin-kit/chat). A person WhatsApp knows by two ids is one person, and nobody but its author or the owner can
// change or take back a message.
import { plain, ref } from '@fleet/plugin-kit';
import { KEEP_DAYS, DAY_MS, recent, waitingId, type Chat, type Conversation, type Message } from '@fleet/plugin-kit/chat';
import type { Change, Me, News, Said } from '../wire.ts';

export interface Place { name?: string; archived?: boolean; mutedUntil?: number | null }
export interface Person { saved?: string; own?: string }
/** `heard`: when it first came here, which can be long after it was written. */
export type Kept = Said & { heard?: number };
export interface Book {
  /** By conversation id. */
  places: Map<string, Place>;
  people: Map<string, Person>;
  /** From a person's hidden id to the one by phone number. */
  same: Map<string, string>;
  /** By conversation, then by message id. */
  said: Map<string, Map<string, Kept>>;
}
/** What has to be written, by key. */
export interface Dirty { places: Set<string>; people: Set<string>; same: Set<string>; said: Set<string> }

export const emptyBook = (): Book => ({ places: new Map(), people: new Map(), same: new Map(), said: new Map() });

const MAX_PER_CHAT = 60;
const MAX_MESSAGES = 2000;
const MAX_WORDS = 600;
const PHONE = '@s.whatsapp.net', GROUP = '@g.us';

/** What is known with what is new, or null when that changes nothing. */
const changed = <T extends object>(was: T | undefined, now: T): T | null => {
  const next = { ...was, ...now };
  return JSON.stringify(next) === JSON.stringify(was ?? {}) ? null : next;
};
/** The one id of a person, or of a group, whichever it was called by. */
const one = (book: Book, id: string): string => book.same.get(id) ?? id;

/** Who wrote it; null: the owner. */
const writerOf = (book: Book, m: Said): string | null => (m.mine ? null : one(book, m.by ?? m.chat));
/** The owner may change anything, the others what they wrote. */
const mayChange = (book: Book, m: Said, c: Change): boolean => c.by === null || writerOf(book, m) === one(book, c.by);

/** A conversation may have been kept under either id of its person. */
function find(book: Book, chat: string, id: string): Kept | undefined {
  const direct = book.said.get(chat)?.get(id);
  if (direct) return direct;
  for (const [other, all] of book.said) if (other !== chat && one(book, other) === one(book, chat) && all.has(id)) return all.get(id);
  return undefined;
}

/** Puts `news` in the book, forgets what is too old or too much, and says what changed. */
export function take(book: Book, news: News, now: Date): Dirty {
  const dirty: Dirty = { places: new Set(), people: new Set(), same: new Set(), said: new Set() };
  const put = (m: Kept) => {
    book.said.set(m.chat, (book.said.get(m.chat) ?? new Map<string, Kept>()).set(m.id, m));
    dirty.said.add(m.chat);
  };

  for (const s of news.same) if (book.same.get(s.lid) !== s.phone) { book.same.set(s.lid, s.phone); dirty.same.add(s.lid); }
  const cleared = new Set(news.cleared.map((id) => one(book, id)));
  for (const chat of book.said.keys()) if (cleared.has(one(book, chat))) { book.said.delete(chat); dirty.said.add(chat); }
  for (const { id, ...c } of news.chats) {
    const next = changed<Place>(book.places.get(id), c);
    if (next) { book.places.set(id, next); dirty.places.add(id); }
  }
  for (const { id, ...p } of news.people) {
    const next = changed<Person>(book.people.get(id), p);
    if (next) { book.people.set(id, next); dirty.people.add(id); }
  }
  for (const m of news.messages) {
    // WhatsApp sends one again when it could not be opened the first time. An id is its writer's to choose, though: a message
    // of somebody else's with the same one takes nobody's place.
    const was = find(book, m.chat, m.id);
    if (was && writerOf(book, was) !== writerOf(book, m)) continue;
    put({ ...m, heard: was ? was.heard : now.getTime(), ...(was ? { chat: was.chat } : {}), ...(was?.reacted ? { reacted: true } : {}) });
  }
  for (const r of news.reactions) { const m = find(book, r.chat, r.id); if (m) put({ ...m, reacted: r.on }); }
  for (const c of news.changes) {
    const m = find(book, c.chat, c.id);
    // It names the owner only since it was edited: it waits from then on.
    if (!m && c.now) put({ ...c.now, heard: now.getTime() });
    if (!m || !mayChange(book, m, c)) continue;
    if (c.text === null) { book.said.get(m.chat)!.delete(m.id); dirty.said.add(m.chat); } else put({ ...m, text: c.text });
  }

  const since = now.getTime() - KEEP_DAYS * DAY_MS;
  for (const [chat, all] of book.said) {
    const left = [...all.values()].filter((m) => m.at >= since).sort((a, b) => a.at - b.at).slice(-MAX_PER_CHAT);
    if (left.length !== all.size) dirty.said.add(chat);
    if (left.length) book.said.set(chat, new Map(left.map((m) => [m.id, m]))); else book.said.delete(chat);
  }
  return dirty;
}

/** The book opened for reading: every id of a person leads to all they are known by. */
class Pages {
  private readonly lids = new Map<string, string[]>();
  private readonly names = new Map<string, string>();
  constructor(private readonly book: Book, private readonly me: Me | null, private readonly now: Date) {
    for (const [lid, phone] of book.same) this.lids.set(phone, [...(this.lids.get(phone) ?? []), lid]);
  }

  /** All they are known by, the one they go by first. */
  ids(id: string): string[] { const first = one(this.book, id); return [...new Set([first, id, ...(this.lids.get(first) ?? [])])]; }
  private isMe(id: string): boolean { return this.me !== null && this.ids(id).some((i) => i === this.me!.id || i === this.me!.lid); }

  /** As the owner's phone would call them: the name they are saved by, `~` and the name they chose, or their number. */
  name(id: string): string {
    const known = this.names.get(id);
    if (known !== undefined) return known;
    const ids = this.ids(id);
    const people = ids.map((i) => this.book.people.get(i)).filter((p) => p !== undefined);
    const saved = people.map((p) => plain(p.saved, 80)).find(Boolean), own = people.map((p) => plain(p.own, 78)).find(Boolean);
    const phone = ids.find((i) => i.endsWith(PHONE));
    const name = saved ?? (own ? `~${own}` : phone ? `+${phone.slice(0, -PHONE.length)}` : 'Someone');
    this.names.set(id, name);
    return name;
  }

  /** The text with the people it names by name: WhatsApp writes `@` and a number. */
  text(m: Said): string {
    const named = new Map((m.names ?? []).map((id) => [id.slice(0, id.indexOf('@')), id]));
    const called = (as: string, user: string): string => {
      const id = named.get(user);
      return id ? `@${this.isMe(id) ? 'you' : this.name(id)}` : as;
    };
    return plain(named.size ? m.text.replace(/@(\d{5,20})/g, called) : m.text, MAX_WORDS, true);
  }

  conversation(id: string): Conversation {
    const places = this.ids(id).map((i) => this.book.places.get(i)).filter((p) => p !== undefined);
    const group = id.endsWith(GROUP);
    const number = id.endsWith(PHONE) ? id.slice(0, -PHONE.length) : '';
    const muted = places.some((p) => p.archived || (p.mutedUntil ?? 0) > this.now.getTime());
    return {
      id: ref(id), kind: group ? 'group' : 'direct', title: group ? plain(places.find((p) => p.name)?.name, 120) : this.name(id),
      ...(/^\d{6,15}$/.test(number) ? { link: `https://wa.me/${number}` } : {}), ...(muted ? { muted } : {}),
    };
  }
}

/** The last `n` of each conversation. */
function newest(all: readonly Message[], n: number): Message[] {
  const left = new Map<string, number>();
  return all.toReversed().filter((m) => { const at = left.get(m.conversation) ?? 0; left.set(m.conversation, at + 1); return at < n; }).reverse();
}

/** The book as the chat card, the digest and the summary read it, with what the owner and the reader had `decided`. */
export function chatOf(book: Book, me: Me | null, now: Date, decided: Pick<Chat, 'seen' | 'gists'>): Chat {
  const pages = new Pages(book, me, now);
  const messages: Message[] = [];
  for (const all of book.said.values()) for (const m of all.values()) {
    messages.push({
      id: ref(m.id), conversation: one(book, m.chat), who: m.mine ? 'You' : pages.name(m.by ?? m.chat), mine: m.mine,
      ...(m.by ? { by: one(book, m.by) } : {}), at: new Date(m.at).toISOString(), ...(m.heard ? { heard: new Date(m.heard).toISOString() } : {}), text: pages.text(m),
      ...(m.toMe ? { toMe: true } : {}), ...(m.reacted ? { reacted: true } : {}),
    });
  }
  let left = recent(messages, now);
  // Too much for one card: every chat gives up its oldest, so that who has waited longest is not pushed out by who writes most.
  for (let n = MAX_PER_CHAT / 2; left.length > MAX_MESSAGES && n >= 1; n = Math.floor(n / 2)) left = newest(left, n);
  const ids = [...new Set(left.map((m) => m.conversation))];
  const seen = { ...decided.seen }, gists = { ...decided.gists };
  const carry = (from: string, to: string) => {
    if (seen[from] > (seen[to] ?? '')) seen[to] = seen[from];
    if (gists[from]) gists[to] ??= gists[from];
  };
  // What waits goes by another id from the day WhatsApp says that two are one person: what was decided goes along.
  for (const id of ids) if (!id.endsWith(GROUP)) for (const other of pages.ids(id).slice(1)) carry(waitingId({ id: ref(other), kind: 'direct' }), waitingId({ id: ref(id), kind: 'direct' }));
  for (const { conversation, by } of left) if (by) for (const other of pages.ids(by).slice(1)) carry(waitingId({ id: ref(conversation), kind: 'group' }, { by: ref(other) }), waitingId({ id: ref(conversation), kind: 'group' }, { by: ref(by) }));
  return { conversations: ids.map((id) => pages.conversation(id)), seen, gists, messages: left.map((m) => ({ ...m, conversation: ref(m.conversation), ...(m.by ? { by: ref(m.by) } : {}) })) };
}
