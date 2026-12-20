// A chat account as a plugin keeps it (ADR-017 §10): its conversations, their recent messages, and what the owner and a
// reader made of them. And the one rule that matters, pure: who waits for the owner. Code decides it, from who wrote last;
// a model may only put it in fewer words, so no message can talk somebody off the list.
import { z } from 'zod/v4';
import { ref } from '../plain.ts';

const When = z.iso.datetime({ offset: true });

export const Conversation = z.object({
  id: z.string(), kind: z.enum(['direct', 'group', 'channel']),
  /** A person's or a group's name: other people chose it. */
  title: z.string(),
  /** Opens it in its own app. */
  link: z.string().optional(),
  /** Read up to here in the app itself, where the provider says so. */
  readAt: When.optional(),
  /** The owner silenced it there: only a mention or a reply to them waits. */
  muted: z.boolean().optional(),
});
export type Conversation = z.infer<typeof Conversation>;

export const Message = z.object({
  id: z.string(), conversation: z.string(),
  /** The message it answers in a thread, or the thread's first. */
  thread: z.string().optional(),
  who: z.string(), mine: z.boolean(), at: When, text: z.string(),
  /** Its writer by an id that stays when their name changes; absent: the name. */
  by: z.string().optional(),
  /** When it first came here, where that can be long after it was written: until then the owner could not have seen it. */
  heard: When.optional(),
  /** It names the owner, or answers them. */
  toMe: z.boolean().optional(),
  /** The owner reacted to it: seen and answered enough. */
  reacted: z.boolean().optional(),
  /** An app or an integration wrote it: nobody waits. */
  bot: z.boolean().optional(),
  link: z.string().optional(),
});
export type Message = z.infer<typeof Message>;

/** `about`: a mark of the messages it was written about, words included. */
export const Gist = z.object({ gist: z.string(), ask: z.enum(['reply', 'decide', 'do', 'fyi']).optional(), due: z.string().optional(), about: z.string(), at: When });
export type Gist = z.infer<typeof Gist>;

/** What every chat plugin's data holds; a plugin adds its own fields beside these. */
export const Chat = z.object({
  conversations: z.array(Conversation),
  messages: z.array(Message),
  /** By what waits (its id): the owner has seen it up to here. */
  seen: z.record(z.string(), When),
  gists: z.record(z.string(), Gist),
});
export type Chat = z.infer<typeof Chat>;
export const EMPTY: Chat = { conversations: [], messages: [], seen: {}, gists: {} };

/** Someone who waits for the owner: in a direct chat, or one person who spoke to them in the open of a group or in one of its threads. */
export interface Waiting {
  /** Stable while it waits, and says nothing of whose it is. */
  id: string;
  conversation: Conversation;
  /** Their messages since the owner last answered there, oldest first. */
  messages: Message[];
  why: 'direct' | 'mention';
}

export const DAY_MS = 86_400_000;
/** How long messages are kept: a digest is about now, and what is not kept cannot leak. */
export const KEEP_DAYS = 7;
const PER_CONVERSATION = 60;

/** When the owner could first have seen it. */
export const came = (m: Message): number => Date.parse(m.heard ?? m.at);
export const writer = (m: Message): string => m.by ?? m.who;

/** The recent messages only, the newest of each conversation, each once and in order; those of one moment stay as they came. */
export function recent(messages: readonly Message[], now: Date): Message[] {
  const since = now.getTime() - KEEP_DAYS * DAY_MS;
  const once = new Map(messages.map((m) => [`${m.conversation} ${m.id}`, m]));
  const left = new Map<string, number>();
  return [...once.values()].filter((m) => Date.parse(m.at) >= since).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).reverse()
    .filter((m) => { const n = (left.get(m.conversation) ?? 0) + 1; left.set(m.conversation, n); return n <= PER_CONVERSATION; }).reverse();
}

/**
 * What waits goes by this id, and «Seen» and gists are kept by it: a direct chat is one place; in the open of a group, and in
 * each of its threads, every person waits apart (`by`), or the last who spoke would hide the others.
 */
export function waitingId(c: Pick<Conversation, 'id' | 'kind'>, o: { thread?: string; by?: string } = {}): string {
  return ref(c.kind === 'direct' ? c.id : `${c.id} ${o.thread ?? ''} ${o.by ?? ''}`);
}

/**
 * Who waits: in a direct chat, whoever wrote last when it was not the owner; elsewhere, whoever named or answered the owner
 * and got nothing back there. An answer ends it, and so does a reaction to theirs or «Seen»; a later message starts it again.
 */
export function waitingIn(chat: Chat): Waiting[] {
  const conversations = new Map(chat.conversations.map((c) => [c.id, c]));
  const said = chat.messages.filter((m) => conversations.has(m.conversation)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const out: Waiting[] = [];
  for (const all of Map.groupBy(said, (m) => (conversations.get(m.conversation)!.kind === 'direct' ? m.conversation : `${m.conversation} ${m.thread ?? ''}`)).values()) {
    const conversation = conversations.get(all[0].conversation)!;
    const { thread } = all[0];
    const direct = conversation.kind === 'direct';
    const after = all.slice(all.findLastIndex((m) => m.mine) + 1);
    for (const theirs of direct ? [after] : Map.groupBy(after, writer).values()) {
      if (!theirs.length) continue;
      const id = waitingId(conversation, { thread, by: writer(theirs[0]) });
      const seen = chat.seen[id] ? Date.parse(chat.seen[id]) : -Infinity;
      const since = theirs.slice(theirs.findLastIndex((m) => m.reacted) + 1).filter((m) => !m.bot && came(m) > seen);
      const why = direct && !conversation.muted ? 'direct' : 'mention';
      const open = why === 'direct' ? since : since.filter((m) => m.toMe);
      if (open.length) out.push({ id, conversation, messages: open, why });
    }
  }
  // Who has waited longest comes first.
  return out.sort((a, b) => Date.parse(a.messages[0].at) - Date.parse(b.messages[0].at) || a.id.localeCompare(b.id));
}

/** The moment the owner has to have looked at to have seen all of `messages`. */
export const upTo = (messages: readonly Message[]): string => new Date(Math.max(...messages.map(came))).toISOString();

/** Messages by others the app itself says are unread; null where the provider does not say. */
export function unread(chat: Chat): number | null {
  const read = new Map(chat.conversations.filter((c) => c.readAt).map((c) => [c.id, Date.parse(c.readAt!)]));
  return read.size ? chat.messages.filter((m) => !m.mine && read.has(m.conversation) && Date.parse(m.at) > read.get(m.conversation)!).length : null;
}
