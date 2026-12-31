// A chat account's card and what Lysica may know of it, drawn from the model alone (ADR-017 §6, §8): the same for Slack and
// WhatsApp, so the owner reads one thing and not two. Pure.
import type { CardDraft, CardItem } from '@fleet/protocol';
import type { Connection } from '../context.ts';
import { wholeOf } from '../define.ts';
import { plain, ref } from '../plain.ts';
import { unread, waitingIn, type Chat, type Waiting } from './model.ts';

/** Who waits on the card, the longest first, and in the digest: as many as a list can hold. The others are counted. */
export const MAX_ITEMS = 50;
/** Of them, with their words in the digest. */
const MAX_WITH_WORDS = 24;

export const aboutOf = (w: Waiting): string => ref(w.messages.map((m) => `${m.id} ${m.text}`).join('\n'));
/** What a model wrote about it, while it is still about these very words: none came since, and none was changed. */
export const gistOf = (chat: Chat, w: Waiting) => { const g = chat.gists[w.id]; return g?.about === aboutOf(w) ? g : undefined; };

/** Their last words, and of many messages the first too: it often says what they came for, and the rest only how they ended. */
function theirWords(w: Waiting, max: number): string {
  const all = w.messages.map((m) => plain(m.text, max, true)).filter(Boolean);
  let first = all.length > 4 ? [all[0], '…'] : [];
  const last = all.slice(first.length ? -3 : -4), text = () => [...first, ...last].join('\n');
  if (text().length > max) first = [];
  while (last.length > 1 && text().length > max) last.shift();
  return text();
}

function itemOf(chat: Chat, w: Waiting): CardItem {
  const last = w.messages.at(-1)!;
  const gist = gistOf(chat, w);
  const direct = w.conversation.kind === 'direct';
  const link = last.link ?? w.conversation.link;
  // Who it is: the other one of a direct chat, by its name, or who wrote last in a group. Not known: said so, for the page counts people by name.
  const name = plain(w.conversation.title, 120), who = direct ? '' : plain(last.who, 120);
  return {
    // A person who wrote is news and no decision (H-22): quiet, and marked so that the page can say who wrote.
    id: w.id, title: name || (direct ? 'A direct message' : 'A group'), tone: 'quiet', message: true, ...((direct ? name : who) ? {} : { unnamed: true as const }), icon: direct ? 'user' : 'chat',
    ...(who ? { who } : {}), detail: theirWords(w, 1000) || 'Sent something that is not text',
    ...(gist ? { gist: plain(`${gist.gist}${gist.due ? ` (by ${gist.due})` : ''}`, 200) } : {}),
    at: w.messages[0].at, ...(link ? { href: link } : {}), actions: [{ id: 'seen', label: 'Seen', icon: 'check' }],
  };
}

/** Its one card: who waits, longest first, and what was read to say so. Quiet also while people wait: only a decision is amber (H-22). */
export function chatCard<C, D extends Chat>(c: Connection<C, D>, o: { icon: string; coverage?: string }): CardDraft {
  const chat = c.data;
  const waiting = chat ? waitingIn(chat) : [];
  const people = new Set(waiting.map((w) => w.conversation.id)).size;
  const news = chat ? unread(chat) : null;
  const headline = !chat ? null : !waiting.length ? 'Nobody waits for you'
    : people === 1 ? `${plain(waiting[0].conversation.title, 80) || 'Someone'} waits for you` : `${people} conversations wait for you`;
  return {
    id: 'waiting', instance: c.instance, title: c.title, icon: o.icon, size: 'm', tone: chat ? 'quiet' : 'unknown',
    ...(headline ? { headline } : {}),
    blocks: [
      ...(waiting.length ? [{ type: 'list' as const, items: waiting.slice(0, MAX_ITEMS).map((w) => itemOf(chat!, w)), ...(waiting.length > MAX_ITEMS ? { more: waiting.length - MAX_ITEMS } : {}) }] : []),
      ...(chat ? [{ type: 'stats' as const, stats: [
        { label: 'Waiting', value: String(waiting.length) },
        ...(news === null ? [] : [{ label: 'Unread', value: String(news) }]),
        { label: 'Conversations', value: String(new Set(chat.messages.map((m) => m.conversation)).size) },
      ] }] : []),
    ],
    ...(o.coverage ? { coverage: plain(o.coverage, 300) } : {}),
    ...(waiting.length ? { actions: [{ id: 'summarise', label: 'Summarise', icon: 'sparkles' }, { id: 'seen', label: 'All seen', icon: 'check' }] } : {}),
  };
}

/** The longest waiting and the newest, when they are too many. */
const ends = <T>(list: readonly T[], n: number): T[] => (list.length <= n ? [...list] : [...list.slice(0, n / 2), ...list.slice(-n / 2)]);

/**
 * For Lysica: what code counted, and apart from it, by connection, what people wrote and what a model made of it. `own`:
 * what else a plugin counts, such as how much of the account it has read (`whole: false`: not all of it).
 */
export function digestOf<C, D extends Chat>(all: ReadonlyArray<Connection<C, D>>, own?: (data: D) => Record<string, unknown>): { facts: unknown; words: Record<string, unknown> } {
  const read = all.flatMap((c) => (c.data ? [{ id: c.instance, c, data: c.data, waiting: waitingIn(c.data), more: own?.(c.data) ?? {} }] : []));
  return {
    facts: {
      ...Object.fromEntries(all.map((c) => [c.instance, { read: false, ...wholeOf(c, false) }])),
      ...Object.fromEntries(read.map(({ id, c, data, waiting, more }) => [id, {
        read: true, ...more, ...wholeOf(c, more.whole !== false), unread: unread(data), count: waiting.length,
        waiting: ends(waiting, MAX_ITEMS).map((w) => ({ id: w.id, why: w.why, since: w.messages[0].at, messages: w.messages.length })),
      }])),
    },
    words: Object.fromEntries(read.map(({ id, data, waiting }) => [id, Object.fromEntries(ends(waiting, MAX_WITH_WORDS).map((w) => {
      const g = gistOf(data, w);
      return [w.id, {
        where: plain(w.conversation.title, 120), who: plain(w.messages.at(-1)!.who, 120), text: theirWords(w, 600),
        ...(g ? { gist: g.gist, ...(g.ask ? { ask: g.ask } : {}), ...(g.due ? { due: g.due } : {}) } : {}),
      }];
    }))])),
  };
}
