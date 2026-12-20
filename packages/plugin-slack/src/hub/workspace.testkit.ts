// A small Slack for this package's tests: a workspace they fill as they go, answering the calls the plugin makes the way
// Slack's documentation says, pages and bounds included, and failing on the call they name.
import { json, type Upstream } from '@fleet/plugin-kit/testing';

export const NOW = new Date('2026-12-16T15:00:00Z');
export const ME = 'U0SAM';

export interface Msg {
  ts: string; text?: string; user?: string; subtype?: string; bot_id?: string; thread_ts?: string; parent_user_id?: string;
  reactions?: Array<{ name: string; count: number; users: string[] }>;
  reply_users?: string[]; latest_reply?: string; reply_count?: number; subscribed?: boolean;
}
export interface Room { id: string; name?: string; partner?: string; kind: 'im' | 'mpim' | 'channel'; messages: Msg[] }

export class Workspace {
  readonly rooms: Room[] = [];
  readonly people = new Map<string, { name: string; bot?: boolean }>([[ME, { name: 'Sam' }]]);
  groups: Array<{ id: string; handle: string; users: string[] }> = [];
  account: Record<string, unknown> = { url: 'https://studio.slack.com/', team: 'Studio', user: 'sam', team_id: 'T0STUDIO', user_id: ME };
  /** Each call in turn: its method, and what it asked. */
  calls: Array<{ method: string; q: URLSearchParams }> = [];
  /** Answers instead of the workspace, when it answers at all. */
  instead: (method: string, q: URLSearchParams) => Response | undefined = () => undefined;
  most = 200;
  private n = 0;

  constructor(public now: Date = NOW) {}

  ago(minutes: number): string { return `${Math.floor(this.now.getTime() / 1000) - minutes * 60}.${String(++this.n).padStart(6, '0')}`; }
  person(id: string, name: string, bot = false): string { this.people.set(id, { name, bot }); return id; }
  room(kind: Room['kind'], id: string, o: { name?: string; partner?: string } = {}): Room {
    const r = { id, kind, messages: [], ...o };
    this.rooms.push(r);
    return r;
  }
  say(room: Room, user: string, text: string, minutesAgo: number, o: Partial<Msg> = {}): Msg {
    const m: Msg = { ts: this.ago(minutesAgo), user, text, ...o };
    room.messages.push(m);
    return m;
  }
  reply(room: Room, first: Msg, user: string, text: string, minutesAgo: number, o: Partial<Msg> = {}): Msg {
    const m = this.say(room, user, text, minutesAgo, { thread_ts: first.ts, parent_user_id: first.user, ...o });
    const replies = room.messages.filter((x) => x.thread_ts === first.ts && x !== first);
    const reply_users = [...new Set(replies.map((x) => x.user!))].slice(0, 5);
    Object.assign(first, { thread_ts: first.ts, reply_count: replies.length, reply_users, latest_reply: m.ts });
    return m;
  }
  asked(method: string): URLSearchParams[] { return this.calls.filter((c) => c.method === method).map((c) => c.q); }

  readonly upstream: Upstream = (url, init) => {
    const method = url.pathname.replace('/api/', ''), q = url.searchParams;
    this.calls.push({ method, q });
    if (url.hostname !== 'slack.com' || init.method !== 'GET') return new Response('', { status: 404 });
    if (!/^Bearer \S+$/.test(init.headers.authorization ?? '')) return no('not_authed');
    return this.instead(method, q) ?? this.answer(method, q);
  };

  private answer(method: string, q: URLSearchParams): Response {
    const room = this.rooms.find((r) => r.id === q.get('channel'));
    switch (method) {
      case 'auth.test': return json({ ok: true, ...this.account });
      case 'auth.revoke': return json({ ok: true, revoked: true });
      case 'usergroups.list': return json({ ok: true, usergroups: this.groups });
      case 'users.conversations': return this.page('channels', this.rooms.map(({ id, kind, name, partner }) => (
        kind === 'im' ? { id, is_im: true, user: partner } : { id, name, is_im: false, is_mpim: kind === 'mpim', is_channel: kind === 'channel' })), q);
      case 'conversations.history': {
        if (!room) return no('channel_not_found');
        const top = room.messages.filter((m) => (!m.thread_ts || m.thread_ts === m.ts || m.subtype === 'thread_broadcast') && inside(m, q));
        return this.page('messages', top.sort((a, b) => Number(b.ts) - Number(a.ts)), q);
      }
      case 'conversations.replies': {
        const first = room?.messages.find((m) => m.ts === q.get('ts'));
        if (!room || !first) return no(room ? 'thread_not_found' : 'channel_not_found');
        const replies = room.messages.filter((m) => m.thread_ts === first.ts && m !== first && inside(m, q));
        return this.page('messages', [first, ...replies.sort((a, b) => Number(a.ts) - Number(b.ts))], q);
      }
      case 'users.info': {
        const id = q.get('user') ?? '', p = this.people.get(id);
        if (!p) return no('user_not_found');
        return json({ ok: true, user: { id, name: 'handle', real_name: p.name, is_bot: p.bot === true, profile: { display_name: p.name } } });
      }
      default: return no('unknown_method');
    }
  }

  private page(key: string, list: unknown[], q: URLSearchParams): Response {
    const at = Number(q.get('cursor') ?? 0), end = at + Math.min(this.most, Number(q.get('limit') ?? 100));
    const more = end < list.length;
    return json({ ok: true, [key]: list.slice(at, end), has_more: more, response_metadata: { next_cursor: more ? String(end) : '' } });
  }
}

export const no = (error: string, more: object = {}, headers: Record<string, string> = {}): Response => json({ ok: false, error, ...more }, 200, headers);

function inside(m: Msg, q: URLSearchParams): boolean {
  const at = Number(m.ts), from = Number(q.get('oldest') ?? 0), to = Number(q.get('latest') ?? Infinity);
  return (at > from && at < to) || (q.get('inclusive') === 'true' && (at === from || at === to));
}
