// What a round remembers for the next ones, in the connection's own state: whose account it is, how far each conversation
// and each followed thread was read, what people are called, and the owner's user groups. All of it belongs to one account
// of one workspace: a token of another one starts from nothing.
import { NeedsSetup, ref, z, type Collection, type PluginContext } from '@fleet/plugin-kit';
import { DAY_MS } from '@fleet/plugin-kit/chat';
import { Refused, type SlackApi } from './api.ts';
import type { Data, Owner, Person } from './model.ts';
import type { Place } from './plan.ts';

const Account = z.object({ token: z.string(), userId: z.string(), teamId: z.string(), handle: z.string(), url: z.string() });
const PlaceShape = z.object({
  last: z.string().optional(), read: z.string(), hole: z.object({ from: z.string(), to: z.string() }).optional(), week: z.string().optional(), refused: z.boolean().optional(),
});
const Thread = z.object({
  conversation: z.string(), ts: z.string(),
  /** The owner started it or wrote in it. */
  mine: z.boolean(),
  last: z.string().optional(), read: z.string(),
  /** It has a reply still to be read. Its first message told so, and may not be read again. */
  more: z.boolean().optional(),
});
export type Thread = z.infer<typeof Thread>;
const Known = z.object({ name: z.string(), bot: z.boolean(), at: z.string() });
const Groups = z.object({ mine: z.array(z.string()), names: z.record(z.string(), z.string()), at: z.string() });

/** A name is asked for again after a week while it is in use, and forgotten after a month. */
const NAME_FRESH_DAYS = 7, NAME_KEPT_DAYS = 30;
/** A thread nobody writes in is followed this long: people come back to one after a week, seldom after two. */
const FOLLOW_DAYS = 14;
/** An owner who writes fifty messages a day in channels, each a thread that may get its first answer late, stays under this. */
const MAX_THREADS = 1000;

/** A collection as a map read once, so that a round does not open the same sealed values again and again. */
class Kept<T> {
  readonly map: Map<string, T>;
  constructor(private readonly c: Collection<T>) { this.map = c.all(); }
  set(key: string, value: T): void { this.map.set(key, value); this.c.set(key, value); }
  delete(key: string): void { this.map.delete(key); this.c.delete(key); }
  clear(): void { for (const key of [...this.map.keys()]) this.delete(key); }
}

const states = (ctx: PluginContext<object, Data>) => ({
  account: ctx.state('account', (v) => Account.parse(v)),
  groups: ctx.state('groups', (v) => Groups.parse(v)),
  places: new Kept<Place>(ctx.state('places', (v) => PlaceShape.parse(v))),
  threads: new Kept<Thread>(ctx.state('threads', (v) => Thread.parse(v))),
  people: new Kept<z.infer<typeof Known>>(ctx.state('people', (v) => Known.parse(v))),
});
export type Memory = ReturnType<typeof states> & {
  owner: Owner;
  /** The account by a name of our own: the person and their workspace. */
  id: string;
  /** What was last read of this account: the places say what comes after it. */
  before: Data | null;
};

/** Asks Slack who the token stands for once for each token. */
export async function recall(ctx: PluginContext<object, Data>, api: SlackApi): Promise<Memory> {
  const s = states(ctx);
  const token = ref(ctx.secret('token') ?? '');
  const known = s.account.get('me');
  let me = known;
  if (!me || me.token !== token) {
    const r = await api.me();
    if (r.bot_id) throw new NeedsSetup('That is the app\'s bot token, which sees only what the app was added to: copy the user token, which starts with xoxp-');
    me = { token, userId: r.user_id, teamId: r.team_id, handle: r.user ?? '', url: r.url };
    if (known && (known.userId !== me.userId || known.teamId !== me.teamId)) {
      for (const kept of [s.places, s.threads, s.people]) kept.clear();
      s.groups.delete('mine');
    }
    s.account.set('me', me);
  }
  const id = ref(`${me.teamId} ${me.userId}`);
  const before = ctx.data?.account === id ? ctx.data : null;
  if (!before) {
    // Without the messages read up to it, going on from a place would skip them: it starts again from a week ago.
    for (const [key, place] of [...s.places.map]) if (place.last) s.places.delete(key);
    s.threads.clear();
  }
  return { ...s, owner: { userId: me.userId, handle: me.handle, url: me.url }, id, before };
}

/** The user groups the owner is in, and what each is called, asked once a day. A workspace on a free plan has none. */
export async function groupsOf(m: Memory, api: SlackApi, now: Date): Promise<{ mine: ReadonlySet<string>; names: ReadonlyMap<string, string> }> {
  let g = m.groups.get('mine');
  if (!g || now.getTime() - Date.parse(g.at) > DAY_MS) {
    let all: Awaited<ReturnType<SlackApi['groups']>> = [];
    try { all = await api.groups(); } catch (e) { if (!(e instanceof Refused)) throw e; }
    const mine = all.filter((x) => x.users?.includes(m.owner.userId)).map((x) => x.id);
    g = { mine, names: Object.fromEntries(all.slice(0, 500).map((x) => [x.id, x.handle ?? ''])), at: now.toISOString() };
    m.groups.set('mine', g);
  }
  return { mine: new Set(g.mine), names: new Map(Object.entries(g.names)) };
}

/** Looks up at most `calls` of the people asked for, the first first: the ones not known, then the ones known long ago. */
export async function learnPeople(m: Memory, api: SlackApi, ids: readonly string[], now: Date, calls: number): Promise<void> {
  const wanted = [...new Set(ids)].filter((id) => /^[UW][A-Z0-9]{1,39}$/.test(id) && id !== m.owner.userId);
  const days = (p: { at: string }) => (now.getTime() - Date.parse(p.at)) / DAY_MS;
  const unknown = wanted.filter((id) => !m.people.map.has(id));
  const old = wanted.filter((id) => m.people.map.has(id) && days(m.people.map.get(id)!) > NAME_FRESH_DAYS);
  for (const id of [...unknown, ...old].slice(0, calls)) {
    let p: Person = { name: '', bot: false };
    try {
      const u = await api.person(id);
      p = { name: u.profile?.display_name || u.real_name || u.profile?.real_name || u.name || '', bot: u.is_bot === true };
    } catch (e) { if (!(e instanceof Refused)) throw e; }
    m.people.set(id, { ...p, name: p.name.slice(0, 120), at: now.toISOString() });
  }
  for (const [id, p] of [...m.people.map]) if (days(p) > NAME_KEPT_DAYS) m.people.delete(id);
}

/**
 * Lets go of what is gone: conversations the owner left, and threads nobody has written in for long. Where there are too many,
 * last of all those with a reply still to read or where somebody waits (`waits`, by their key).
 */
export function forget(m: Memory, here: ReadonlySet<string>, waits: ReadonlyMap<string, unknown>, now: Date): void {
  for (const id of [...m.places.map.keys()]) if (!here.has(id)) m.places.delete(id);
  const last = (t: Thread) => Number(t.last ?? t.ts);
  const weight = ([key, t]: [string, Thread]) => (t.more || waits.has(key) ? 2 : t.mine ? 1 : 0);
  const byAge = [...m.threads.map].sort((a, b) => weight(b) - weight(a) || last(b[1]) - last(a[1]));
  const since = (now.getTime() - FOLLOW_DAYS * DAY_MS) / 1000;
  for (const [i, [key, t]] of byAge.entries()) if (i >= MAX_THREADS || !here.has(t.conversation) || last(t) < since) m.threads.delete(key);
}
