// Slack's stand-in, asked as the plugin asks it: its pages, its threads, its two accounts and its way of failing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, type Answer } from './provider.ts';
import { slack } from './slack.ts';

const NOW = new Date('2026-12-16T15:00:00Z');
const provider = (now = NOW) => slack(world(() => now));
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function ask(p: ReturnType<typeof provider>, method: string, params: Record<string, string> = {}, token = 'a-token'): Promise<Body> {
  const url = new URL(`https://slack.com/api/${method}?${new URLSearchParams(params)}`);
  const a: Answer = await p.answer({ url, method: 'GET', headers: token ? { authorization: `Bearer ${token}` } : {}, body: '' });
  return a.body as Body;
}

async function pages(p: ReturnType<typeof provider>, method: string, params: Record<string, string>, list: string): Promise<{ all: Body[]; calls: number }> {
  const all: Body[] = [];
  for (let cursor = '', calls = 1; ; calls++) {
    const r = await ask(p, method, { ...params, limit: '200', ...(cursor ? { cursor } : {}) });
    assert.equal(r.ok, true);
    all.push(...r[list]);
    cursor = r.response_metadata.next_cursor;
    if (!cursor) return { all, calls };
  }
}

test('a token says whose it is; another one is another account; none is refused as Slack refuses it', async () => {
  const p = provider();
  const me = await ask(p, 'auth.test');
  assert.deepEqual([me.ok, me.user_id, me.team_id, me.url], [true, 'U0SAM', 'T0STUDIO', 'https://stand-in-studio.slack.com/']);
  assert.equal((await ask(p, 'auth.test', {}, 'the-other-token')).team_id, 'T1NEIGHBOURS');
  assert.deepEqual(await ask(p, 'auth.test', {}, ''), { ok: false, error: 'not_authed' });
  assert.deepEqual(await ask(p, 'no.such.method'), { ok: false, error: 'unknown_method' });
});

test('conversations come in pages, of the kinds asked for', async () => {
  const p = provider();
  const { all, calls } = await pages(p, 'users.conversations', { types: 'public_channel,private_channel,mpim,im', exclude_archived: 'true' }, 'channels');
  assert.ok(calls > 1, 'more than one page');
  assert.equal(new Set(all.map((c) => c.id)).size, all.length);
  assert.ok(all.some((c) => c.is_im && c.user) && all.some((c) => c.is_mpim) && all.some((c) => c.is_private && !c.is_mpim));
  assert.ok((await pages(p, 'users.conversations', {}, 'channels')).all.every((c) => c.is_channel && !c.is_private), 'public channels when nothing is said');
});

test('a history is the newest first, within its bounds, without replies; a thread is the oldest first, with its first message', async () => {
  const p = provider();
  const { all } = await pages(p, 'conversations.history', { channel: 'C0DESIGN' }, 'messages');
  assert.deepEqual(all.map((m) => m.user), ['U0LEO', 'U0SAM']);
  const first = all[1];
  assert.deepEqual([first.thread_ts, first.reply_count, first.reply_users], [first.ts, 1, ['U0LEO']]);
  const thread = (await ask(p, 'conversations.replies', { channel: 'C0DESIGN', ts: first.ts })).messages;
  assert.deepEqual(thread.map((m: Body) => [m.ts === first.ts, m.parent_user_id]), [[true, undefined], [false, 'U0SAM']]);
  assert.equal(thread[1].ts, first.latest_reply);
  const after = { channel: 'C0DESIGN', oldest: first.ts };
  assert.equal((await ask(p, 'conversations.history', after)).messages.length, 1, 'the message at the bound is left out');
  assert.equal((await ask(p, 'conversations.history', { ...after, inclusive: 'true' })).messages.length, 2);
  assert.equal((await ask(p, 'conversations.replies', { channel: 'C0DESIGN', ts: '1.000001' })).error, 'thread_not_found');
  assert.equal((await ask(p, 'conversations.history', { channel: 'C0NOWHERE' })).error, 'channel_not_found');
});

test('a message keeps its id while the clock moves on, so that «Seen» means something', async () => {
  let now = NOW;
  const p = slack(world(() => now));
  const ids = async () => (await ask(p, 'conversations.history', { channel: 'D0ANA' })).messages.map((m: Body) => m.ts);
  const before = await ids();
  now = new Date(NOW.getTime() + 3_600_000);
  assert.deepEqual(await ids(), before);
  assert.equal(before.length, 3);
});

test('people and user groups', async () => {
  const p = provider();
  const user = async (id: string) => (await ask(p, 'users.info', { user: id })).user;
  assert.deepEqual([(await user('U0ANA')).profile.display_name, (await user('U0DEPLOYAPP')).is_bot], ['Ana', true]);
  assert.equal((await ask(p, 'users.info', { user: 'U0NOBODY' })).error, 'user_not_found');
  assert.equal((await ask(p, 'usergroups.list')).usergroups[0].users, undefined, 'its people only when asked for');
  assert.deepEqual((await ask(p, 'usergroups.list', { include_users: 'true' })).usergroups[0].users, ['U0SAM', 'U0MEI']);
});

test('it fails as Slack does: a login that is over with a 200, too many calls with a 429 that says for how long', () => {
  const p = provider(), asked = { url: new URL('https://slack.com/api/auth.test'), method: 'GET', headers: {}, body: '' };
  assert.deepEqual(p.fails!('auth', asked), { body: { ok: false, error: 'invalid_auth' } });
  const slow = p.fails!('slow', asked)!;
  assert.deepEqual([slow.status, slow.headers, (slow.body as Body).error], [429, { 'retry-after': '30' }, 'ratelimited']);
  assert.equal(p.fails!('down', asked), null, 'the server\'s own 500');
});
