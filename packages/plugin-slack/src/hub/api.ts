// Slack's Web API as this plugin uses it: one GET a call with the token in its header, Slack's own way of failing (HTTP 200
// with ok:false) turned into the kit's errors, and the shapes it answers with, tolerant of all it may add or leave out.
import { AuthNeeded, NeedsSetup, RetryAfter, z, type PluginContext } from '@fleet/plugin-kit';

const opt = <T>(shape: z.ZodType<T>) => shape.optional().catch(undefined);
/** A list in which one odd entry costs that entry only; one with nothing but odd entries is an answer we cannot read, not an empty one. */
const many = <T>(shape: z.ZodType<T>) => z.array(z.unknown()).transform((list, check) => {
  const fit = list.flatMap((v) => { const r = shape.safeParse(v); return r.success ? [r.data] : []; });
  if (list.length && !fit.length) check.addIssue({ code: 'custom', message: 'no entry fits' });
  return fit;
});
const Id = z.string().regex(/^[A-Z0-9]{1,40}$/);
/** Seconds and a counter: a message's id in its conversation, and when it was written. */
const Ts = z.string().regex(/^\d{1,12}\.\d{1,6}$/);

const RawMessage = z.object({
  ts: Ts, text: opt(z.string()), user: opt(z.string()), subtype: opt(z.string()), thread_ts: opt(Ts),
  username: opt(z.string()), bot_profile: opt(z.object({ name: opt(z.string()) })),
  reactions: opt(many(z.object({ users: many(z.string()) }))),
  /** On a thread's first message only. `reply_users` are five at most; whether a history has `subscribed` Slack does not say. */
  reply_users: opt(z.array(z.string())), latest_reply: opt(Ts), subscribed: opt(z.boolean()),
  /** On a reply only: who wrote the thread's first message. */
  parent_user_id: opt(z.string()),
});
export type RawMessage = z.infer<typeof RawMessage>;

const RawConversation = z.object({ id: Id, name: opt(z.string()), user: opt(z.string()), is_im: opt(z.boolean()), is_mpim: opt(z.boolean()) });
export type RawConversation = z.infer<typeof RawConversation>;

const Page = z.object({ response_metadata: opt(z.object({ next_cursor: opt(z.string()) })) });
const Messages = Page.extend({ messages: many(RawMessage) });
const Conversations = Page.extend({ channels: many(RawConversation) });
const Me = z.object({ url: z.string(), user_id: Id, team_id: Id, user: opt(z.string()), bot_id: opt(z.string()) });
const Usergroups = z.object({ usergroups: many(z.object({ id: Id, handle: opt(z.string()), users: opt(z.array(z.string())) })) });
const Person = z.object({ user: z.object({
  name: opt(z.string()), real_name: opt(z.string()), is_bot: opt(z.boolean()),
  profile: opt(z.object({ display_name: opt(z.string()), real_name: opt(z.string()) })),
}) });

const Said = z.object({ ok: z.boolean(), error: opt(z.string()), needed: opt(z.string()) });

/** Slack answered, and refused this one question: the next may well be answered. */
export class Refused extends Error {
  override name = 'SlackRefused';
  constructor(readonly code: string) { super('Slack refused one question'); }
}

const LOGIN_OVER = new Set(['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'token_expired']);
/** Slack itself is in trouble: nothing it says now means anything about one conversation. */
const TROUBLE = new Set(['internal_error', 'fatal_error', 'service_unavailable', 'request_timeout']);

function slower(res: Response): RetryAfter {
  const seconds = Number(res.headers.get('retry-after'));
  return new RetryAfter((Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000);
}

function failure(said: z.infer<typeof Said>, res: Response): Error {
  const code = /^[a-z_]{1,60}$/.test(said.error ?? '') ? said.error! : 'unknown';
  if (LOGIN_OVER.has(code)) return new AuthNeeded('Slack no longer takes this token: install the app again and paste the new one');
  if (code === 'ratelimited') return slower(res);
  if (code === 'not_allowed_token_type') return new NeedsSetup('That is not a user token: copy the one that starts with xoxp-');
  if (code === 'missing_scope') {
    const scopes = (said.needed ?? '').split(',').filter((s) => s.length <= 40 && /^[a-z:._]+$/.test(s)).slice(0, 4);
    const lacks = scopes.length ? ` (it lacks ${scopes.join(', ')})` : '';
    return new NeedsSetup(`The app may not read all it needs${lacks}: add that in Slack under «OAuth & Permissions», install it again and paste the new token`);
  }
  return TROUBLE.has(code) ? Object.assign(new Error('Slack is in trouble'), { code }) : new Refused(code);
}

/** Part of a conversation or a thread. `whole`: nothing of what was asked for was left unread. `calls`: what it cost. */
export interface Part { messages: RawMessage[]; whole: boolean; calls: number }

const PAGE = '200';

export function slackApi(ctx: PluginContext<unknown, unknown>) {
  async function ask<T>(method: string, params: Record<string, string>, shape: z.ZodType<T>): Promise<T> {
    const token = ctx.secret('token');
    if (!token) throw new AuthNeeded('Paste the app\'s user token');
    if (!/^[\x21-\x7e]+$/.test(token)) throw new NeedsSetup('That is not a token: copy the one that starts with xoxp-');
    const res = await ctx.fetch(`https://slack.com/api/${method}?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${token}` } });
    if (res.status === 429) throw slower(res);
    if (!res.ok) throw new Error(`Slack answered ${res.status}`);
    const body: unknown = await res.json();
    const said = Said.parse(body);
    if (!said.ok) throw failure(said, res);
    return shape.parse(body);
  }

  async function part(method: string, params: Record<string, string>, pages: number): Promise<Part> {
    const messages: RawMessage[] = [];
    let cursor = '';
    for (let calls = 1; ; calls++) {
      const r = await ask(method, { ...params, limit: PAGE, ...(cursor ? { cursor } : {}) }, Messages);
      messages.push(...r.messages);
      cursor = r.response_metadata?.next_cursor ?? '';
      if (!cursor || calls >= pages) return { messages, whole: !cursor, calls };
    }
  }

  return {
    me: () => ask('auth.test', {}, Me),
    /** Every conversation the owner is in, the archived ones left out. */
    async conversations(): Promise<RawConversation[]> {
      const all: RawConversation[] = [];
      let cursor = '';
      for (let page = 0; page < 30; page++) {
        const asked = { types: 'public_channel,private_channel,mpim,im', exclude_archived: 'true', limit: PAGE, ...(cursor ? { cursor } : {}) };
        const r = await ask('users.conversations', asked, Conversations);
        all.push(...r.channels);
        cursor = r.response_metadata?.next_cursor ?? '';
        if (!cursor) break;
      }
      return all;
    },
    /** From `oldest` to `latest` (now), both included; the newest pages come first. Replies in threads are not among them. */
    history: (channel: string, oldest: string, latest: string | undefined, pages: number) =>
      part('conversations.history', { channel, oldest, ...(latest ? { latest } : {}), inclusive: 'true' }, pages),
    /** A thread's first message, and its replies from `oldest` on, that one included; the oldest pages come first. */
    replies: (channel: string, ts: string, oldest: string) => part('conversations.replies', { channel, ts, oldest, inclusive: 'true' }, 2),
    groups: async () => (await ask('usergroups.list', { include_users: 'true' }, Usergroups)).usergroups,
    person: async (user: string) => (await ask('users.info', { user }, Person)).user,
    revoke: async (): Promise<void> => { await ask('auth.revoke', {}, z.unknown()); },
  };
}
export type SlackApi = ReturnType<typeof slackApi>;
