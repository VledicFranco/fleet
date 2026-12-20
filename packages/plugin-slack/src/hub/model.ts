// From Slack's shapes to the chat every chat plugin keeps (@fleet/plugin-kit/chat). Pure: what a message means to the owner
// (theirs, to them, answered with a reaction, a machine's), where it is found, and what of a round is kept.
import { plain, z } from '@fleet/plugin-kit';
import { Chat, KEEP_DAYS, DAY_MS, waitingIn, writer, type Conversation, type Message } from '@fleet/plugin-kit/chat';
import type { RawConversation, RawMessage } from './api.ts';
import { namesOwner, wordsOf, type Names } from './text.ts';

/**
 * For the card to say: how many conversations the last round read and how many there are, and of what is not known yet the
 * conversations whose turn is still to come, the ones read only in part, the threads with a reply to read, and what Slack
 * refuses. `apps`: chats with apps, which are not read.
 */
const Round = z.object({
  read: z.number(), of: z.number(), late: z.number(), part: z.number(), threads: z.number(), refused: z.number(), apps: z.number(),
});
/** `account`: whose it is, as memory.ts names it. The messages of another are never gone on from. */
export const Data = Chat.extend({ account: z.string(), round: Round });
export type Data = z.infer<typeof Data>;

/** Who the token stands for, and where their workspace is. */
export interface Owner { userId: string; handle: string; url: string }
export interface Person { name: string; bot: boolean }

/** A conversation of the owner's, with the other person's id when it is direct. */
export interface Listed { id: string; kind: Conversation['kind']; name: string; partner?: string }

const MAX_TEXT = 1200;
/** Of who waits, in all and in one conversation, and of where somebody was answered: together well under the 4 MiB a connection may keep. */
const MAX_MESSAGES = 1200, MAX_OF_ONE = 60, MAX_ANSWERED = 1500;

export const timeOf = (ts: string): string => new Date(Math.floor(Number(ts) * 1000)).toISOString();
export const tsOf = (at: Date): string => `${Math.floor(at.getTime() / 1000)}.000000`;
export const weekAgo = (now: Date): string => tsOf(new Date(now.getTime() - KEEP_DAYS * DAY_MS));
export const threadKey = (conversation: string, ts: string): string => `${conversation}/${ts}`;

export function listed(c: RawConversation): Listed {
  const kind = c.is_im ? 'direct' : c.is_mpim ? 'group' : 'channel';
  return { id: c.id, kind, name: c.name ?? '', ...(c.is_im && c.user ? { partner: c.user } : {}) };
}

/** `mpdm-ana--leo--sam-1`, as Slack names a group of people, without the owner's own name in it. */
const groupTitle = (name: string, handle: string): string =>
  name.replace(/^mpdm-/, '').replace(/-\d+$/, '').split('--').filter((n) => n && n !== handle).join(', ');

/** The workspace's own address, when it is one of Slack's. */
function home(url: string): string | null {
  const u = URL.parse(url);
  return u?.protocol === 'https:' && u.hostname.endsWith('.slack.com') ? u.origin : null;
}

/** As Slack writes a message's own link; a reply's also opens its thread. */
export function linkOf(url: string, conversation: string, ts?: string, thread?: string): string | undefined {
  const at = home(url);
  if (!at) return undefined;
  const message = ts ? `/p${ts.replace('.', '')}` : '';
  return `${at}/archives/${conversation}${message}${ts && thread && thread !== ts ? `?thread_ts=${thread}&cid=${conversation}` : ''}`;
}

export interface World { owner: Owner; groups: ReadonlySet<string>; people: ReadonlyMap<string, Person>; names: Names }

/** People coming, going and renaming things: nobody says anything to anybody. A kind not known here is taken for speech. */
const HOUSEKEEPING = new Set([
  'assistant_app_thread', 'bot_add', 'bot_remove', 'document_mention', 'ekm_access_denied', 'file_mention',
  'pinned_item', 'unpinned_item', 'reminder_add', 'tombstone',
]);
export const isSpeech = ({ subtype = '' }: RawMessage): boolean => !HOUSEKEEPING.has(subtype) && !/^(channel|group)_/.test(subtype);

/** An app's own user, or none at all. A person who wrote through an app is a person: that is known once they are looked up. */
const isBot = (m: RawMessage, people: ReadonlyMap<string, Person>): boolean =>
  !m.user || m.user === 'USLACKBOT' || m.subtype === 'bot_message' || people.get(m.user)?.bot === true;

/** `theirs`: the owner started the thread it answers in, or took part in it. */
export function messageOf(m: RawMessage, c: Listed, w: World, theirs: boolean): Message {
  const mine = m.user === w.owner.userId;
  const bot = !mine && isBot(m, w.people);
  const reply = m.thread_ts !== undefined && m.thread_ts !== m.ts;
  const known = w.people.get(m.user ?? '')?.name;
  const link = linkOf(w.owner.url, c.id, m.ts, m.thread_ts);
  return {
    // In Slack every message in the open can begin a thread. It is the first of its own from the start, so that nothing the
    // owner decided about it is lost when somebody answers there.
    id: m.ts, conversation: c.id, thread: m.thread_ts ?? m.ts,
    who: mine ? 'You' : plain(bot ? m.bot_profile?.name ?? m.username ?? known ?? '' : known, 120) || (bot ? 'An app' : 'Someone'),
    ...(m.user && !mine ? { by: m.user } : {}), mine, at: timeOf(m.ts), text: plain(wordsOf(m.text ?? '', w.names), MAX_TEXT, true),
    ...(!mine && ((reply && theirs) || namesOwner(m.text ?? '', w.owner.userId, w.groups)) ? { toMe: true } : {}),
    ...(m.reactions?.some((r) => r.users.includes(w.owner.userId)) ? { reacted: true } : {}),
    ...(bot ? { bot: true } : {}), ...(link ? { link } : {}),
  };
}

/**
 * Whether a message can make somebody wait, or end it. The rest (what machines say, and what people in a channel say to
 * each other) is not kept: what is not kept cannot leak, and it would push a mention out of a busy channel.
 */
const matters = (m: Message, kind: Conversation['kind']): boolean => !m.bot && (kind === 'direct' || m.mine || m.toMe === true || m.reacted === true);

/** One stretch that was read: of a conversation, or of one of its threads. All it holds between the two is in `messages`. */
export interface Stretch { conversation: string; thread?: string; from: string; to?: string; messages: Message[] }

/** The most each may have for all of it to fit in `room`: who has less leaves the rest to the others. At least two. */
export function share(sizes: readonly number[], room: number, most: number): number {
  let n = 2;
  while (n < most && sizes.reduce((sum, s) => sum + Math.min(s, n + 1), 0) <= room) n++;
  return n;
}

const inTheOpen = (m: Message): boolean => m.thread === m.id;
const byId = (a: Message, b: Message): number => Number(a.id) - Number(b.id);

/**
 * Only what says who waits, of `messages` in their order. In each thread, and each direct chat: the owner's last answer,
 * without its words, because the question may be read again; and what each person said after it. What the owner says in the
 * open also answers what was asked in the open before. Nothing of it is left out while there is room. Where there is none, the
 * most is taken from who has the most, their first words (they say since when) and their newest are kept: nobody's many words
 * push out another, nor does all that was answered.
 */
function needed(messages: readonly Message[], here: ReadonlyMap<string, Listed>): Message[] {
  const spoke = new Map(messages.filter((m) => m.mine && inTheOpen(m)).map((m) => [m.conversation, Number(m.id)]));
  const standing = (m: Message): boolean => !inTheOpen(m) || Number(m.id) >= (spoke.get(m.conversation) ?? 0);
  const isDirect = (m: Message): boolean => here.get(m.conversation)!.kind === 'direct';
  const rows: Message[][] = [], answers: Message[] = [];
  for (const all of Map.groupBy(messages, (m) => (isDirect(m) ? m.conversation : threadKey(m.conversation, m.thread!))).values()) {
    const end = all.findLastIndex((m) => m.mine), after = all.slice(end + 1);
    if (end >= 0) answers.push(all[end]);
    for (const theirs of isDirect(all[0]) ? [after] : Map.groupBy(after, writer).values()) {
      const row = theirs.slice(Math.max(0, theirs.findLastIndex((m) => m.reacted)));
      if (row.length === 1 && row[0].reacted) answers.push(row[0]); else rows.push(row.filter(standing));
    }
  }
  // What one person said in the open is one thing here, each message of it a thread or not.
  const speaker = (m: Message): string => `${m.conversation} ${inTheOpen(m) ? '' : m.thread} ${writer(m)}`;
  const byWho = [...Map.groupBy(rows.flat(), speaker).values()];
  const waiting = [...Map.groupBy(byWho, (r) => r[0].conversation).values()];
  const sizes = (own: readonly Message[][]) => own.map((r) => Math.min(r.length, MAX_OF_ONE));
  const totals = waiting.map((own) => sizes(own).reduce((a, b) => a + b, 0));
  const room = share(totals, MAX_MESSAGES, MAX_MESSAGES);
  const kept = waiting.flatMap((own) => {
    const most = share(sizes(own), room, MAX_OF_ONE);
    return own.flatMap((r) => (r.length <= most ? r : [r[0], ...r.slice(1 - most)]));
  });
  return [
    ...kept.sort(byId).slice(-MAX_MESSAGES),
    ...answers.filter(standing).sort(byId).slice(-MAX_ANSWERED).map((m) => ({ ...m, text: '' })),
  ].sort(byId);
}

/** What was kept, with what was read in its place: a message taken back, or changed, in Slack is so here too. */
export function merged(kept: readonly Message[], read: readonly Stretch[], here: ReadonlyMap<string, Listed>, now: Date): Message[] {
  const covers = (s: Stretch, m: Message) => s.conversation === m.conversation
    && Number(m.id) >= Number(s.from) && (s.to === undefined || Number(m.id) <= Number(s.to))
    && (s.thread === undefined ? inTheOpen(m) : m.thread === s.thread && !inTheOpen(m));
  const byConversation = Map.groupBy(read, (s) => s.conversation);
  const isIn = (m: Message) => here.has(m.conversation) && Number(m.id) >= Number(weekAgo(now));
  const keyOf = (m: Message) => threadKey(m.conversation, m.id);
  // Read again, it still came here when it first did.
  const had = new Map(kept.map((m) => [keyOf(m), m.heard]));
  const again = ({ heard, ...m }: Message): Message => { const at = had.has(keyOf(m)) ? had.get(keyOf(m)) : heard; return { ...m, ...(at ? { heard: at } : {}) }; };
  const left = kept.filter((m) => isIn(m) && !byConversation.get(m.conversation)?.some((s) => covers(s, m)));
  const news = read.flatMap((s) => s.messages).filter((m) => isIn(m) && matters(m, here.get(m.conversation)!.kind)).map(again);
  const once = new Map([...left, ...news].map((m) => [keyOf(m), m]));
  // In the order of Slack's own ids: two messages of one second may differ in them only, and then in no time of ours.
  return needed([...once.values()].sort(byId), here);
}

/** The conversations that have something kept, as the card names them. */
export function conversationsOf(messages: readonly Message[], here: ReadonlyMap<string, Listed>, w: World): Conversation[] {
  return [...new Set(messages.map((m) => m.conversation))].map((id) => {
    const c = here.get(id)!;
    const title = c.kind === 'direct' ? w.people.get(c.partner ?? '')?.name ?? '' : c.kind === 'group' ? groupTitle(c.name, w.owner.handle) : `#${c.name}`;
    const link = linkOf(w.owner.url, id);
    return { id, kind: c.kind, title: plain(title, 120), ...(link ? { link } : {}) };
  });
}

/**
 * Where somebody waits, and from which message on: read again from there, because an answer given as a reaction, or a
 * message taken back, shows only on the message itself. By conversation, and by thread for a reply.
 */
export function waitingFrom(chat: Chat): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of waitingIn(chat).flatMap((w) => w.messages)) {
    const key = m.thread && m.thread !== m.id ? threadKey(m.conversation, m.thread) : m.conversation;
    if (!out.has(key) || Number(m.id) < Number(out.get(key))) out.set(key, m.id);
  }
  return out;
}
