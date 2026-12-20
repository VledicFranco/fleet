// Slack's stand-in: two made-up workspaces (a studio the owner works in, and the neighbours at home for a token with
// «other» in it) and the calls of its Web API a reader makes. It answers as Slack does: a failure is HTTP 200 with
// ok:false, lists come in pages the caller must follow, and a thread's replies are not in the conversation's own history.
import type { Answer, Asked, Provider, World } from './provider.ts';

interface Said {
  user?: string; text: string; at: Date; subtype?: string;
  /** The app's name, when an app wrote it. */
  bot?: string;
  reactions?: Record<string, string[]>;
  replies?: Said[];
  /** The owner follows the thread in Slack. */
  subscribed?: boolean;
}
interface Room { id: string; name?: string; partner?: string; kind: 'channel' | 'private' | 'im' | 'mpim'; topic?: string; said: Said[] }
interface Person { name: string; real: string; title?: string; bot?: boolean }
interface Team {
  id: string; name: string; url: string; me: string;
  people: Record<string, Person>;
  groups: Array<{ id: string; handle: string; name: string; users: string[] }>;
  rooms: Room[];
}
type Message = Record<string, unknown> & { ts: string };

const HOUR = 60;

function studio(w: World): Team {
  const me = 'U0SAM', ana = 'U0ANA', leo = 'U0LEO', noor = 'U0NOOR', priya = 'U0PRIYA', tomas = 'U0TOMAS', mei = 'U0MEI', app = 'U0DEPLOYAPP';
  /** People talking to each other, one after the other, over the last day or so. */
  const chatter = (who: string[], lines: string[]): Said[] =>
    lines.map((text, i) => ({ user: who[i % who.length], text, at: w.ago(7 * HOUR * (lines.length - i)) }));
  const direct = (id: string, partner: string, said: Said[]): Room => ({ id, partner, kind: 'im', said });
  const quiet = ['support', 'engineering', 'product', 'reading-list', 'travel', 'lunch'];
  return {
    id: 'T0STUDIO', name: 'Stand-in Studio', url: 'https://stand-in-studio.slack.com/', me,
    people: {
      [me]: { name: 'sam', real: 'Sam' },
      [ana]: { name: 'ana', real: 'Ana', title: 'Operations' },
      [leo]: { name: 'leo', real: 'Leo', title: 'Design' },
      [noor]: { name: 'noor', real: 'Noor', title: 'Engineering' },
      [priya]: { name: 'priya', real: 'Priya', title: 'Product' },
      [tomas]: { name: 'tomas', real: 'Tomas', title: 'Support' },
      [mei]: { name: 'mei', real: 'Mei', title: 'Engineering' },
      [app]: { name: 'deploys', real: 'Deploys', bot: true },
    },
    groups: [
      { id: 'S0ONCALL', handle: 'on-call', name: 'On call this week', users: [me, mei] },
      { id: 'S0DESIGN', handle: 'design', name: 'Design', users: [leo] },
    ],
    rooms: [
      direct('D0ANA', ana, [
        { user: me, text: 'Morning! I will look at the contract after lunch.', at: w.ago(26 * HOUR) },
        {
          user: ana, at: w.ago(190),
          text: 'The supplier sent the *final* contract: <https://files.stand-in.example/contract|contract v4>. They need a yes or no by Thursday.',
        },
        { user: ana, text: 'Only the delivery date changed &amp; I think it is fine. Can you confirm?', at: w.ago(184) },
      ]),
      direct('D0LEO', leo, [
        { user: leo, text: 'Is the blue one ok for the poster?', at: w.ago(5 * HOUR) },
        { user: me, text: 'Yes, go with the blue one :+1:', at: w.ago(4 * HOUR) },
      ]),
      direct('D0NOOR', noor, [{ user: noor, text: 'Do you have ten minutes today? I would rather not write this one down.', at: w.ago(47) }]),
      direct('D0TOMAS', tomas, [
        { user: tomas, text: 'The invoice question is solved, nothing for you to do.', at: w.ago(20 * HOUR), reactions: { white_check_mark: [me] } },
      ]),
      direct('D0MEI', mei, [
        { user: mei, text: 'Thanks for yesterday!', at: w.ago(50 * HOUR) },
        { user: me, text: 'Any time.', at: w.ago(49 * HOUR) },
      ]),
      direct('D0APP', app, [{ user: app, bot: 'Deploys', text: 'Your build passed.', at: w.ago(35) }]),
      { id: 'G0OFFSITE', name: 'mpdm-sam--ana--priya-1', kind: 'mpim', said: [
        { user: priya, text: 'Dates for the offsite: the 14th or the 21st?', at: w.ago(9 * HOUR) },
        { user: ana, text: `Both work for me. <@${me}>?`, at: w.ago(8 * HOUR) },
      ] },
      { id: 'C0LAUNCH', name: 'launch', kind: 'channel', topic: 'The spring launch', said: [
        ...chatter([priya, leo, mei], ['Copy for the landing page is in the folder.', 'New screenshots are up.', 'Staging is updated.']),
        { user: priya, text: `<@${me}> who signs off the price page? We freeze it tomorrow.`, at: w.ago(125) },
      ] },
      { id: 'C0DESIGN', name: 'design', kind: 'channel', topic: 'Reviews on Tuesdays', said: [
        { user: me, text: 'First draft of the icons, opinions welcome.', at: w.ago(30 * HOUR), subscribed: true, replies: [
          { user: leo, text: 'The calendar one reads as a grid at small sizes. Shall I redraw it?', at: w.ago(80) },
        ] },
        { user: leo, text: 'Fonts are licensed until March.', at: w.ago(12 * HOUR), replies: [{ user: mei, text: 'Good to know.', at: w.ago(11 * HOUR) }] },
      ] },
      { id: 'C0INCIDENTS', name: 'incidents', kind: 'channel', said: [
        { user: app, bot: 'Deploys', text: 'Deploy 412 finished.', at: w.ago(5 * HOUR) },
        { user: tomas, text: '<!subteam^S0ONCALL|@on-call> two customers cannot export their reports since this morning.', at: w.ago(95) },
      ] },
      { id: 'C0GENERAL', name: 'general', kind: 'channel', topic: 'Everybody', said: [
        { user: mei, subtype: 'channel_join', text: `<@${mei}> has joined the channel`, at: w.ago(100 * HOUR) },
        { user: ana, text: '<!here> the office is closed on Friday.', at: w.ago(6 * HOUR) },
      ] },
      { id: 'C0HIRING', name: 'hiring', kind: 'private', said: [
        { user: priya, text: `<@${me}> notes from the interview are in. Strong yes from me.`, at: w.ago(22 * HOUR), subscribed: true, replies: [
          { user: me, text: 'Same here, let us make an offer.', at: w.ago(21 * HOUR) },
        ] },
      ] },
      { id: 'C0RANDOM', name: 'random', kind: 'channel', said: chatter([leo, tomas, noor], [
        'The bakery downstairs is back.', 'Somebody left a blue umbrella.', 'It is mine, thank you.', 'Chess on Wednesday?',
      ]) },
      ...quiet.map((name, i): Room => (
        { id: `C0MORE${i}`, name, kind: 'channel', said: chatter([tomas, mei, noor, priya], [`Notes for ${name} are pinned.`, 'Thanks, reading them now.']) }
      )),
    ],
  };
}

function neighbours(w: World): Team {
  const me = 'U1SAM', mila = 'U1MILA', otto = 'U1OTTO';
  return {
    id: 'T1NEIGHBOURS', name: 'Stand-in Neighbours', url: 'https://stand-in-neighbours.slack.com/', me,
    people: { [me]: { name: 'sam', real: 'Sam' }, [mila]: { name: 'mila', real: 'Mila' }, [otto]: { name: 'otto', real: 'Otto' } },
    groups: [],
    rooms: [
      { id: 'D1MILA', partner: mila, kind: 'im', said: [{ user: mila, text: 'Can you take the school run tomorrow? I can do Thursday.', at: w.ago(64) }] },
      { id: 'D1OTTO', partner: otto, kind: 'im', said: [
        { user: otto, text: 'The ladder is back in your garage.', at: w.ago(28 * HOUR), reactions: { heart: [me] } },
      ] },
      { id: 'C1GARDEN', name: 'shared-garden', kind: 'channel', said: [{ user: otto, text: 'Watering list for the holidays is open.', at: w.ago(33 * HOUR) }] },
    ],
  };
}

/** A message's id: its second and a counter, the same for the same message as long as the week stands. */
const tsOf = (d: Date, n: number): string => `${Math.floor(d.getTime() / 1000)}.${String(100 + n * 100).padStart(6, '0')}`;

/** A conversation's messages as Slack sends them, the newest first, and each thread's, the oldest first. */
function written(room: Room): { top: Message[]; threads: Map<string, Message[]> } {
  let n = 0;
  const threads = new Map<string, Message[]>();
  const one = (s: Said): Message => ({
    type: 'message', ...(s.subtype ? { subtype: s.subtype } : {}), ...(s.user ? { user: s.user } : {}), text: s.text, ts: tsOf(s.at, n++),
    ...(s.bot ? { bot_id: 'B0DEPLOYS', bot_profile: { id: 'B0DEPLOYS', name: s.bot } } : {}),
    ...(s.reactions ? { reactions: Object.entries(s.reactions).map(([name, users]) => ({ name, users, count: users.length })) } : {}),
  });
  const top = room.said.map((s) => {
    const m = one(s);
    if (!s.replies?.length) return m;
    const replies = s.replies.map((r) => ({ ...one(r), thread_ts: m.ts, parent_user_id: s.user }));
    const users = [...new Set(s.replies.map((r) => r.user))];
    const first = {
      ...m, thread_ts: m.ts, reply_count: replies.length, reply_users_count: users.length, reply_users: users, latest_reply: replies.at(-1)!.ts,
      subscribed: s.subscribed === true,
    };
    threads.set(m.ts, [first, ...replies]);
    return first;
  });
  return { top: top.sort((a, b) => Number(b.ts) - Number(a.ts)), threads };
}

const ok = (body: object): Answer => ({ body: { ok: true, ...body } });
const no = (error: string): Answer => ({ body: { ok: false, error } });
const said = (q: URLSearchParams, flag: string): boolean => ['true', '1'].includes(q.get(flag) ?? '');

/** Slack may send fewer than were asked for: here always, so that whoever does not follow the pages shows it. */
const MOST = 12;

function page<T>(list: readonly T[], q: URLSearchParams): { some: T[]; response_metadata: { next_cursor: string } } {
  const at = Number(Buffer.from(q.get('cursor') ?? '', 'base64url').toString().replace('from:', '')) || 0;
  const end = at + Math.min(MOST, Math.max(1, Number(q.get('limit') ?? 100)));
  return { some: list.slice(at, end), response_metadata: { next_cursor: end < list.length ? Buffer.from(`from:${end}`).toString('base64url') : '' } };
}

/** The messages between `oldest` and `latest`, both left out unless `inclusive`, and none from the future. */
function between(list: readonly Message[], q: URLSearchParams, now: Date): Message[] {
  const from = Number(q.get('oldest') ?? 0), to = Number(q.get('latest') ?? now.getTime() / 1000);
  return list.filter((m) => (Number(m.ts) > from && Number(m.ts) < to) || (said(q, 'inclusive') && [from, to].includes(Number(m.ts))));
}

function messages(list: readonly Message[], q: URLSearchParams): Answer {
  const { some, response_metadata } = page(list, q);
  return ok({ messages: some, has_more: response_metadata.next_cursor !== '', response_metadata });
}

function roomOf(r: Room): object {
  if (r.kind === 'im') return { id: r.id, created: 1700000000, is_im: true, is_org_shared: false, user: r.partner, is_user_deleted: false, priority: 0 };
  const group = r.kind === 'mpim';
  return {
    id: r.id, name: r.name, name_normalized: r.name, created: 1700000000, is_channel: !group, is_group: group, is_im: false, is_mpim: group,
    is_private: r.kind !== 'channel', is_archived: false, is_general: r.name === 'general', is_shared: false,
    topic: { value: r.topic ?? '', creator: '', last_set: 0 }, purpose: { value: '', creator: '', last_set: 0 },
  };
}

function personOf(id: string, p: Person, team: string): object {
  return {
    id, team_id: team, name: p.name, deleted: false, real_name: p.real, is_bot: p.bot === true, is_app_user: false,
    profile: { real_name: p.real, display_name: p.bot ? '' : p.real, title: p.title ?? '', team },
  };
}

const TYPES = { channel: 'public_channel', private: 'private_channel', mpim: 'mpim', im: 'im' } as const;

function call(method: string, q: URLSearchParams, t: Team, now: Date): Answer {
  const room = t.rooms.find((r) => r.id === q.get('channel'));
  switch (method) {
    case 'auth.test': return ok({ url: t.url, team: t.name, user: t.people[t.me].name, team_id: t.id, user_id: t.me, is_enterprise_install: false });
    case 'auth.revoke': return ok({ revoked: true });
    case 'users.conversations': {
      const types = (q.get('types') ?? 'public_channel').split(',');
      const { some, response_metadata } = page(t.rooms.filter((r) => types.includes(TYPES[r.kind])), q);
      return ok({ channels: some.map(roomOf), response_metadata });
    }
    case 'conversations.history': return room ? messages(between(written(room).top, q, now), q) : no('channel_not_found');
    case 'conversations.replies': {
      if (!room) return no('channel_not_found');
      const { top, threads } = written(room), ts = q.get('ts') ?? '';
      const thread = threads.get(ts) ?? top.filter((m) => m.ts === ts);
      return thread.length ? messages([thread[0], ...between(thread.slice(1), q, now)], q) : no('thread_not_found');
    }
    case 'users.info': {
      const id = q.get('user') ?? '', p = t.people[id];
      return p ? ok({ user: personOf(id, p, t.id) }) : no('user_not_found');
    }
    case 'usergroups.list': return ok({ usergroups: t.groups.map(({ users, ...g }) => (
      { ...g, team_id: t.id, is_usergroup: true, user_count: String(users.length), ...(said(q, 'include_users') ? { users } : {}) }
    )) });
    default: return no('unknown_method');
  }
}

export const slack = (w: World): Provider => {
  // Made once a day, so that a message keeps its id from one read to the next.
  let day = '', teams: { work: Team; home: Team } | null = null;
  return {
    name: 'slack', hosts: ['slack.com'],
    seeds: [{ plugin: 'slack', title: 'Studio', values: { token: 'xoxp-seed' } }, { plugin: 'slack', title: 'Neighbours', values: { token: 'xoxp-other' } }],
    answer({ url, headers, body }: Asked): Answer {
      const today = w.now().toISOString().slice(0, 10);
      if (!teams || today !== day) { day = today; teams = { work: studio(w), home: neighbours(w) }; }
      const q = new URLSearchParams([...new URLSearchParams(body), ...url.searchParams]);
      const token = /^Bearer (\S+)$/.exec(headers.authorization ?? '')?.[1] ?? q.get('token') ?? '';
      if (!token) return no('not_authed');
      return call(url.pathname.replace(/^\/api\//, ''), q, token.includes('other') ? teams.home : teams.work, w.now());
    },
    fails: (mode) => {
      if (mode === 'auth') return no('invalid_auth');
      return mode === 'slow' ? { status: 429, headers: { 'retry-after': '30' }, body: { ok: false, error: 'ratelimited' } } : null;
    },
  };
};
