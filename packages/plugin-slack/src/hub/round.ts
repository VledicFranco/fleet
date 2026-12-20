// One round of reading: which conversations and threads to ask for, from where, what came back and what is kept of it.
// Slack has no «what is new for me» for an app, so each conversation is asked in turn. A round Slack cuts short keeps what
// it read, and the next one begins with the rest.
import { AuthNeeded, NeedsSetup, RetryAfter, type PluginContext } from '@fleet/plugin-kit';
import { DAY_MS, decided } from '@fleet/plugin-kit/chat';
import { Refused, slackApi, type RawMessage, type SlackApi } from './api.ts';
import { forget, groupsOf, learnPeople, recall, type Memory, type Thread } from './memory.ts';
import {
  conversationsOf, isSpeech, listed, merged, messageOf, threadKey, tsOf, waitingFrom, weekAgo, type Data, type Listed, type Stretch, type World,
} from './model.ts';
import { conversationsToRead, threadsToRead, type Place } from './plan.ts';
import { namesOwner, peopleIn } from './text.ts';

/** Calls in one round, give or take the pages of the last one. Slack counts each kind apart: about 50 a minute for the first two, 100 for people. */
const HISTORY_CALLS = 40, THREAD_CALLS = 20, PEOPLE_CALLS = 40;
/** The most pages of one conversation in one go: 600 messages. What is left of it is read in the next rounds. */
const PAGES = 3;
/** Longer ago than the turns of a large workspace take (plan.ts): after a night off, say, what was read then is not «now». */
const LATE_MS = 3 * 3_600_000;
/**
 * How often a conversation is read again from a week ago. Only a thread's first message tells that the owner is in it, and they
 * may join one that is days old. For most conversations that is the one call it takes anyway.
 */
const WEEK_AGAIN_MS = 3_600_000;

interface Got { conversation: string; thread?: string; from: string; to?: string; messages: RawMessage[]; theirs: boolean }
/** `news`: as threadsToRead takes it; `more` of the next round. */
type Followed = Omit<Thread, 'more'> & { news: boolean | null };

const inOrder = (messages: readonly RawMessage[]): string[] => messages.map((m) => m.ts).sort((a, b) => Number(a) - Number(b));
const newest = (messages: readonly RawMessage[]): string | undefined => inOrder(messages).at(-1);
const oldest = (messages: readonly RawMessage[]): string | undefined => inOrder(messages)[0];

class Round {
  readonly got: Got[] = [];
  /** How far each conversation is read now, the ones of the rounds before included. */
  readonly places: Map<string, Place>;
  readonly followed: Map<string, Followed>;
  private historyCalls = 0;
  /** When the round before this one began. */
  private readonly lastRound: number;
  private failedInARow = 0;

  constructor(
    private readonly api: SlackApi, private readonly memory: Memory, private readonly here: ReadonlyMap<string, Listed>,
    private readonly groups: ReadonlySet<string>, private readonly waits: ReadonlyMap<string, string>, private readonly now: Date,
  ) {
    this.places = new Map(memory.places.map);
    this.lastRound = this.places.size ? Math.max(...[...this.places.values()].map((p) => Date.parse(p.read) || 0)) : Infinity;
    this.followed = new Map([...memory.threads.map].map(([key, { more, ...t }]) => [key, { ...t, news: more ?? null }]));
  }

  private get me(): string { return this.memory.owner.userId; }

  /**
   * From the last message seen and a day before it, because only a thread's first message tells of new replies; from the
   * first one that waits, when that is older; and never from more than a week ago.
   */
  private from(last: string | undefined, waits: string | undefined, back: number): string {
    const week = Number(weekAgo(this.now));
    return Math.max(week, Math.min(last ? Number(last) - back / 1000 : week, waits ? Number(waits) : Infinity)).toFixed(6);
  }

  /**
   * After a question that failed, and throws when the next would fail too: a refusal, an answer too large or one that makes
   * no sense is the trouble of that one conversation, but two of the last kinds in a row are Slack's.
   */
  private goOn(e: unknown): void {
    if (e instanceof Refused) return;
    if (e instanceof AuthNeeded || e instanceof NeedsSetup || e instanceof RetryAfter || ++this.failedInARow > 1) throw e;
  }

  async conversations(plan: readonly Listed[]): Promise<void> {
    for (const c of plan) {
      if (this.historyCalls >= HISTORY_CALLS) return;
      try {
        await this.conversation(c);
        this.failedInARow = 0;
      } catch (e) {
        this.goOn(e);
        this.historyCalls++;
        this.places.set(c.id, { ...this.places.get(c.id), read: this.now.toISOString(), refused: true });
      }
    }
  }

  /** What is new in it, then what an earlier round left unread; each is noted as it comes. */
  private async conversation(c: Listed): Promise<void> {
    const { last, hole, week: before } = this.places.get(c.id) ?? {};
    const read = this.now.toISOString(), all = !before || this.now.getTime() - Date.parse(before) >= WEEK_AGAIN_MS;
    const left = hole && Number(hole.to) > Number(weekAgo(this.now)) ? hole : undefined;
    const from = this.from(all ? undefined : last, this.waits.get(c.id), DAY_MS);
    const news = await this.stretch(c, from);
    // Up to the last message seen it was read before: what is missing is what came since.
    const gap = !news.whole && !(Number(last) >= Number(news.from)) ? { from: left?.from ?? last ?? from, to: news.from } : left;
    const now = newest(news.messages) ?? last, place: Place = { ...(now ? { last: now } : {}), read, week: all ? read : before };
    this.places.set(c.id, gap ? { ...place, hole: gap } : place);
    if (!left || !gap) return;
    const older = await this.stretch(c, this.from(gap.from, undefined, 0), gap.to);
    this.places.set(c.id, older.whole ? place : { ...place, hole: { from: gap.from, to: older.from } });
  }

  /** Reads a conversation from one message to another, the newest first; `from` in the answer is how far back it came. */
  private async stretch(c: Listed, from: string, to?: string): Promise<{ from: string; messages: RawMessage[]; whole: boolean }> {
    const p = await this.api.history(c.id, from, to, PAGES);
    this.historyCalls += p.calls;
    const since = p.whole ? from : oldest(p.messages) ?? to ?? tsOf(this.now);
    this.got.push({ conversation: c.id, from: since, ...(to ? { to } : {}), messages: p.messages, theirs: false });
    for (const m of p.messages) this.follow(m, c);
    return { ...p, from: since };
  }

  /**
   * A thread worth reading: the owner's, one they wrote in or were named in, one they follow in Slack, or any in a direct
   * chat. And one of which Slack does not say whether they follow it: only the thread itself can tell. What they wrote in
   * the open is one from the start: a first answer may come days later, when that message is not read again.
   */
  private follow(m: RawMessage, c: Listed): void {
    const ts = m.thread_ts ?? (m.user === this.me && c.kind !== 'direct' ? m.ts : undefined);
    if (!ts) return;
    const key = threadKey(c.id, ts), known = this.followed.get(key), first = ts === m.ts;
    const mine = known?.mine || c.kind === 'direct' || m.user === this.me || (first ? m.reply_users?.includes(this.me) === true : m.parent_user_id === this.me);
    if (!known && !mine && !(first && m.subscribed !== false) && !namesOwner(m.text ?? '', this.me, this.groups)) return;
    const latest = first ? m.latest_reply : m.ts, isNewer = latest !== undefined && Number(latest) > Number(known?.last ?? 0);
    // A reply that stands in the open too says only that the thread is as new as that: more may have been said in it since.
    const news = !m.thread_ts ? false : first && latest ? isNewer : isNewer || !known?.last ? true : null;
    this.followed.set(key, { conversation: c.id, ts, read: '', ...known, mine, news: known?.news || news });
  }

  async threads(): Promise<void> {
    let calls = 0;
    const all = [...this.followed].filter(([, t]) => this.here.has(t.conversation))
      .map(([key, t]) => ({ key, read: t.read, news: t.news, waits: this.waits.has(key), mine: t.mine, thread: t }));
    for (const { key, thread } of threadsToRead(all, THREAD_CALLS, this.now)) {
      if (calls >= THREAD_CALLS) return;
      const { conversation, ts } = thread;
      const from = this.from(thread.last, this.waits.get(key), 0);
      try {
        const p = await this.api.replies(conversation, ts, from);
        calls += p.calls;
        const first = p.messages.find((m) => m.ts === ts), replies = p.messages.filter((m) => m.ts !== ts);
        const mine = thread.mine || first?.user === this.me || first?.reply_users?.includes(this.me) === true || replies.some((m) => m.user === this.me);
        const last = newest(replies) ?? thread.last;
        this.got.push({ conversation, thread: ts, from, ...(p.whole || !last ? {} : { to: last }), messages: replies, theirs: mine });
        this.followed.set(key, { conversation, ts, mine, ...(last ? { last } : {}), read: this.now.toISOString(), news: !p.whole });
        this.failedInARow = 0;
      } catch (e) {
        this.goOn(e);
        calls++;
        this.followed.set(key, { ...thread, read: this.now.toISOString() });
        if (!(e instanceof Refused) || e.code !== 'thread_not_found') continue;
        // Taken back in Slack, and its replies with it.
        this.got.push({ conversation, thread: ts, from, messages: [], theirs: false });
        this.followed.delete(key);
      }
    }
  }

  /** Whose names the kept messages need: who wrote them, whom a direct chat is with, whom they name. */
  async people(): Promise<void> {
    const kept = this.got.flatMap((g) => g.messages.filter((m) => isSpeech(m) && m.user !== this.me
      && (this.here.get(g.conversation)?.kind === 'direct' || g.theirs || namesOwner(m.text ?? '', this.me, this.groups))));
    const partners = this.got.filter((g) => g.messages.length).map((g) => this.here.get(g.conversation)?.partner);
    const ids = [...kept.map((m) => m.user), ...partners, ...kept.flatMap((m) => peopleIn(m.text ?? ''))].filter((id) => id !== undefined);
    await learnPeople(this.memory, this.api, ids, this.now, PEOPLE_CALLS);
  }

  /** Whether the rounds before had read further without it: it came here only now, however long ago it was written. */
  private isLate(conversation: string, thread: string | undefined, ts: string): boolean {
    const place = this.memory.places.map.get(conversation);
    // Never read before: what was written since the last round began came only now.
    if (!place) return Number(ts) * 1000 > this.lastRound;
    const { last, hole } = thread ? { last: this.memory.threads.map.get(threadKey(conversation, thread))?.last, hole: undefined } : place;
    return Number(ts) > Number(last ?? 0) || (hole !== undefined && Number(ts) > Number(hole.from) && Number(ts) < Number(hole.to));
  }

  stretches(w: World): Stretch[] {
    return this.got.map(({ conversation, thread, from, to, messages, theirs }) => {
      const c = this.here.get(conversation)!;
      const said = messages.filter(isSpeech)
        .map((m) => ({ ...messageOf(m, c, w, theirs), ...(this.isLate(conversation, thread, m.ts) ? { heard: this.now.toISOString() } : {}) }));
      return { conversation, from, ...(thread ? { thread } : {}), ...(to ? { to } : {}), messages: said };
    });
  }

  /** How far it got, for the next round: after what it read is safe, or a stop in between would lose it. `waits`: who waits now. */
  remember(waits: ReadonlyMap<string, string>): void {
    const { places, threads } = this.memory;
    const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
    for (const [id, p] of this.places) if (differs(places.map.get(id), p)) places.set(id, p);
    for (const [key, { news, ...t }] of this.followed) {
      const kept: Thread = { ...t, ...(news ? { more: true } : {}) };
      if (differs(threads.map.get(key), kept)) threads.set(key, kept);
    }
    for (const key of [...threads.map.keys()]) if (!this.followed.has(key)) threads.delete(key);
    forget(this.memory, new Set(this.here.keys()), waits, this.now);
  }

  /** Of the conversations that are `open`, what was read now and what is still not known. */
  count(open: readonly Listed[]): Omit<Data['round'], 'apps'> {
    const now = new Set(this.got.filter((g) => !g.thread).map((g) => g.conversation)), places = open.map((c) => this.places.get(c.id));
    const isOld = (read: string) => this.now.getTime() - (Date.parse(read) || 0) > LATE_MS;
    const late = (p: Place | undefined) => !p || (!p.refused && isOld(p.read));
    const unread = (t: Followed) => t.news || (t.news === null && isOld(t.read));
    return {
      read: now.size, of: open.length, late: places.filter(late).length, part: places.filter((p) => p?.hole).length,
      threads: [...this.followed.values()].filter((t) => unread(t) && this.here.has(t.conversation)).length, refused: places.filter((p) => p?.refused).length,
    };
  }
}

export async function readRound(ctx: PluginContext<object, Data>): Promise<void> {
  const now = ctx.now(), api = slackApi(ctx);
  const memory = await recall(ctx, api);
  const groups = await groupsOf(memory, api, now);
  const here = new Map((await api.conversations()).map((c) => [c.id, listed(c)]));
  const { owner, before } = memory, people = memory.people.map;

  // Nobody waits in a chat with an app, with Slack's own robot or with oneself.
  const apps = [...here.values()].filter((c) => c.partner === 'USLACKBOT' || people.get(c.partner ?? '')?.bot);
  const open = [...here.values()].filter((c) => !apps.includes(c) && c.partner !== owner.userId);
  const waits = before ? waitingFrom(before) : new Map<string, string>();
  const plan = conversationsToRead(open, HISTORY_CALLS, { places: memory.places.map, waiting: new Set(waits.keys()), now });

  const round = new Round(api, memory, here, groups.mine, waits, now);
  let trouble: unknown = null;
  try {
    await round.conversations(plan);
    await round.threads();
    await round.people();
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    trouble = e;
  }

  const counts = round.count(open);
  if (round.got.length || !plan.length) {
    const world: World = {
      owner, groups: groups.mine, people,
      names: { me: owner.userId, person: (id) => people.get(id)?.name || undefined, channel: (id) => here.get(id)?.name, group: (id) => groups.names.get(id) },
    };
    const messages = merged(before?.messages ?? [], round.stretches(world), here, now);
    const counted = { ...counts, apps: apps.length };
    ctx.save({ conversations: conversationsOf(messages, here, world), messages, ...decided(ctx), account: memory.id, round: counted });
    ctx.log('read', { ...counted, messages: messages.length });
  }
  round.remember(ctx.data?.account === memory.id ? waitingFrom(ctx.data) : waits);
  if (trouble) throw trouble;
  if (plan.length && !counts.read) throw new Error('Slack refused every conversation');
}
