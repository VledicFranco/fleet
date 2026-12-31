// How a round gets along with Slack: how many calls it makes, where it goes on from, what it keeps of one cut short, and
// what it says of each way Slack refuses. What it does with threads is threads.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthNeeded, NeedsSetup, RetryAfter } from '@fleet/plugin-kit';
import { json } from '@fleet/plugin-kit/testing';
import slack from './index.ts';
import { cardOf, DAY, fails, host, later, NOBODY, NOT_ALL, refresh, texts } from './round.testkit.ts';
import { ME, no, NOW, Workspace } from './workspace.testkit.ts';

/** `direct` chats in which somebody waits, and `channels` in which somebody named the owner. */
function busy(direct: number, channels: number): Workspace {
  const w = new Workspace();
  const ana = w.person('U0ANA', 'Ana');
  for (let i = 0; i < direct; i++) w.say(w.room('im', `D${i}`, { partner: w.person(`U${i}`, `Person ${i}`) }), `U${i}`, `direct ${i}`, 60 + i);
  for (let i = 0; i < channels; i++) w.say(w.room('channel', `C${i}`, { name: `c${i}` }), ana, `<@${ME}> channel ${i}`, 60 + i);
  return w;
}

test('150 conversations: no round makes more than 40 history calls, all are read within a few, and the card says how far it is', async () => {
  const w = busy(60, 90), h = host(w);
  w.most = 100;
  const rounds: number[] = [];
  for (let i = 0; i < 12 && (i === 0 || texts(h).length < 150); i++) {
    later(w, h);
    await refresh(h);
    rounds.push(w.asked('conversations.history').length);
    assert.ok(w.asked('users.info').length <= 40 && w.asked('conversations.replies').length <= 20);
    if (i === 0) assert.equal(cardOf(h).coverage, 'Read 40 of 150 conversations in this round. 110 still to read');
  }
  assert.ok(rounds.every((n) => n <= 40), rounds.join());
  assert.equal(texts(h).length, 150);
  assert.ok(rounds.length <= 5, `${rounds.length} rounds`);
  assert.equal(cardOf(h).coverage, 'Read 40 of 150 conversations in this round');
  assert.equal(h.calls.filter((c) => c.url.includes('auth.test')).length, 1, 'who the owner is, asked once');
  assert.equal(h.calls.filter((c) => c.url.includes('usergroups.list')).length, 1);
});


test('«nobody» is said of what was read, until all of it was; and again after a night in which nothing was', async () => {
  const w = new Workspace(), h = host(w);
  for (let i = 0; i < 50; i++) w.room('channel', `C${i}`, { name: `c${i}` });
  await refresh(h);
  assert.deepEqual([cardOf(h).tone, cardOf(h).headline], ['quiet', NOT_ALL]);
  later(w, h);
  await refresh(h);
  assert.equal(cardOf(h).headline, NOBODY);
  later(w, h, 9 * 60);
  await refresh(h);
  assert.deepEqual([cardOf(h).headline, cardOf(h).coverage], [NOT_ALL, 'Read 40 of 50 conversations in this round. 10 still to read']);
  later(w, h);
  await refresh(h);
  assert.equal(cardOf(h).headline, NOBODY);
});

test('H-22 AC-1: a workspace read in part in which somebody waits is quiet and names them: «nobody» is never said of it', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana');
  for (let i = 0; i < 50; i++) w.room('channel', `C${i}`, { name: `c${i}` });
  w.say(w.room('im', 'D0ANA', { partner: ana }), ana, 'Lunch?', 30);
  await refresh(h);
  assert.match(cardOf(h).coverage!, /^Read \d+ of 51 conversations in this round/);
  assert.deepEqual([cardOf(h).tone, cardOf(h).headline], ['quiet', 'Ana waits for you']);
});

test('a conversation Slack refuses is said in every round, also in those that do not ask for it', async () => {
  const w = new Workspace(), h = host(w);
  for (let i = 0; i < 60; i++) w.room('channel', `C${i}`, { name: `c${i}` });
  w.instead = (m, q) => (m === 'conversations.history' && q.get('channel') === 'C5' ? no('no_permission') : undefined);
  let without = 0;
  for (let i = 0; i < 8; i++) {
    await refresh(h);
    if (i > 1) assert.ok(cardOf(h).headline === NOT_ALL && /1 could not be read/.test(cardOf(h).coverage!), `round ${i}`);
    if (!w.asked('conversations.history').some((q) => q.get('channel') === 'C5')) without++;
    later(w, h);
  }
  assert.ok(without > 1);
  w.instead = () => undefined;
  for (let i = 0; i < 3; i++) { await refresh(h); later(w, h); }
  assert.equal(cardOf(h).headline, NOBODY);
});

test('a workspace that shows nothing to read is not one where nobody waits', async () => {
  const h = host(new Workspace());
  await refresh(h);
  assert.deepEqual([cardOf(h).headline, cardOf(h).coverage], [NOT_ALL, 'Slack shows no conversation to read']);
});

test('more than a round reads of one conversation is said, and read in the next ones, whatever is said meanwhile', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), c = w.room('channel', 'C0BUSY', { name: 'busy' });
  w.say(c, ana, `<@${ME}> urgent`, 3000);
  for (let i = 0; i < 1300; i++) w.say(c, ana, 'talk', 2900 - i);
  await refresh(h);
  assert.deepEqual([cardOf(h).headline, cardOf(h).coverage], [NOT_ALL, 'Read the one conversation. 1 read only in part']);
  later(w, h);
  for (let i = 0; i < 700; i++) w.say(c, ana, 'more talk', 2);
  await refresh(h);
  assert.equal(cardOf(h).headline, NOT_ALL);
  for (let i = 0; i < 3; i++) { later(w, h); await refresh(h); }
  assert.deepEqual(texts(h), ['@you urgent']);
  assert.equal(cardOf(h).coverage, 'Read the one conversation');
  later(w, h);
  await refresh(h);
  assert.ok(w.asked('conversations.history').every((q) => !q.get('latest')), 'and then no more');
});

test('all that was answered in a channel never pushes out somebody who waits there', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), bo = w.person('U0BO', 'Bo'), c = w.room('channel', 'C0HELP', { name: 'help' });
  w.say(c, ana, `<@${ME}> can you approve my access?`, 5 * 24 * 60);
  for (let i = 0; i < 90; i++) { const q = w.say(c, bo, `<@${ME}> question ${i}`, 4 * 24 * 60 - i * 20); w.reply(c, q, ME, 'a secret answer', 4 * 24 * 60 - i * 20 - 5); }
  for (let i = 0; i < 10; i++) { await refresh(h); later(w, h); }
  assert.deepEqual(texts(h), ['@you can you approve my access?']);
  assert.ok(!JSON.stringify(h.ctx.data).includes('a secret answer'), 'that they answered is kept, not what');
});

test('Lysica is told when part of it was not read', async () => {
  const w = busy(0, 60), h = host(w);
  const facts = async () => ((await slack.tools!.digest.run([h.ctx], {})).facts as Record<string, Record<string, unknown>>)['test-1'];
  await refresh(h);
  const { whole, toRead } = await facts();
  assert.deepEqual([whole, toRead], [false, 20]);
  later(w, h);
  await refresh(h);
  assert.equal((await facts()).whole, true);
  h.health = 'auth';
  const { whole: now, why } = await facts();
  assert.deepEqual([now, why], [false, 'auth'], 'nor when its login ended since');
});

test('it goes on from the last message it saw and a day before it, across a restart; without what it kept, from a week ago', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), c = w.room('im', 'D0ANA', { partner: ana });
  w.say(c, ana, 'old news', 8 * 24 * 60);
  const last = w.say(c, ME, 'mine', 30);
  const from = () => Number(w.asked('conversations.history')[0].get('oldest'));
  await refresh(h);
  assert.equal(from(), NOW.getTime() / 1000 - 7 * DAY);
  assert.ok(!JSON.stringify(h.ctx.data).includes('old news'), 'nothing older than a week');
  later(w, h);
  // A restart: the same state and data, another process.
  const again = host(w, undefined, h.ctx.data);
  for (const [k, v] of h.states) again.states.set(k, v);
  await refresh(again);
  assert.ok(Math.abs(from() - (Number(last.ts) - DAY)) < 0.001);
  assert.equal(w.asked('auth.test').length, 0);
  w.calls = [];
  const dropped = host(w);
  for (const [k, v] of h.states) dropped.states.set(k, v);
  await refresh(dropped);
  assert.equal(from(), w.now.getTime() / 1000 - 7 * DAY, 'a place without its messages would skip them');
});

test('an answer in a shape we do not know is an error, never an empty day; one odd entry in it costs that entry', async () => {
  const w = busy(2, 0), h = host(w);
  let channels: object[] = [{ key: 'new-form' }, { key: 'new-form' }];
  w.instead = (m) => (m === 'users.conversations' ? json({ ok: true, channels }) : undefined);
  await fails(h);
  assert.equal(h.ctx.data, null);
  channels = [{ key: 'new-form' }, { id: 'D0', is_im: true, user: 'U0', extra: {} }];
  await refresh(h);
  assert.deepEqual(texts(h), ['direct 0']);
});

test('a long history and a long thread are followed over their pages, and a reply also sent to the channel counts once', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  w.most = 4;
  w.say(c, ana, `<@${ME}> first`, 600);
  for (let i = 0; i < 9; i++) w.say(c, ana, 'talk', 500 - i);
  const began = w.say(c, ME, 'Began', 700);
  for (let i = 0; i < 5; i++) w.reply(c, began, ana, `reply ${i}`, 300 - i);
  w.reply(c, began, ana, 'to all', 200, { subtype: 'thread_broadcast' });
  await refresh(h);
  assert.equal(w.asked('conversations.history').length, 3);
  assert.deepEqual(texts(h), ['@you first', 'reply 0', 'reply 1', 'reply 2', 'reply 3', 'reply 4', 'to all']);
});

test('one conversation Slack refuses does not cost the others theirs, and is said', async () => {
  const w = busy(0, 3), h = host(w);
  w.instead = (m, q) => (m === 'conversations.history' && q.get('channel') === 'C1' ? no('channel_not_found') : undefined);
  await refresh(h);
  assert.equal(texts(h).length, 2);
  assert.equal(cardOf(h).coverage, 'Read 2 of 3 conversations in this round. 1 could not be read');
  w.instead = (m) => (m === 'conversations.history' ? no('channel_not_found') : undefined);
  const e = await fails(h);
  assert.ok(!(e instanceof AuthNeeded || e instanceof NeedsSetup || e instanceof RetryAfter), 'when it refuses all of them, nothing is known');
  assert.equal(texts(h).length, 2, 'and what was known stays');
});

test('a conversation, or a thread, whose answer is too large or makes no sense stops none of the others', async () => {
  const w = busy(0, 6), h = host(w), c = w.room('channel', 'C9PLAN', { name: 'plan' });
  const [huge, ...others] = [90, 80, 70].map((ago) => w.say(c, ME, 'Began', ago));
  for (const t of [huge, ...others]) w.reply(c, t, 'U0ANA', 'An answer', 5);
  w.instead = (m, q) => {
    if (q.get('channel') === 'C1' || (m === 'conversations.replies' && q.get('ts') === huge.ts)) throw new Error('an answer over 8 MiB');
    return undefined;
  };
  for (let i = 0; i < 3; i++) { await refresh(h); later(w, h); }
  assert.equal(texts(h).length, 5 + 2);
  assert.equal(cardOf(h).coverage, 'Read 6 of 7 conversations in this round. 1 thread still to read. 1 could not be read');
});

const conversationsOf = (w: Workspace) => w.rooms.map((r) => r.id).sort();
test('conversations Slack refuses do not take the turn of the others', async () => {
  const w = busy(0, 70), h = host(w), closed = new Set(conversationsOf(w).slice(0, 40));
  w.instead = (m, q) => (m === 'conversations.history' && closed.has(q.get('channel')!) ? no('no_permission') : undefined);
  await fails(h);
  later(w, h);
  await refresh(h);
  assert.ok(texts(h).length >= 30, `${texts(h).length}`);
});

test('told to slow down half way, it keeps what it read, says for how long, and goes on with the rest', async () => {
  const w = busy(0, 10), h = host(w);
  let left = 4;
  w.instead = (m) => (m === 'conversations.history' && left-- <= 0 ? new Response('', { status: 429, headers: { 'retry-after': '45' } }) : undefined);
  const e = await fails(h);
  assert.ok(e instanceof RetryAfter && e.ms === 45_000);
  assert.equal(texts(h).length, 4);
  const first = w.asked('conversations.history').slice(0, 4).map((q) => q.get('channel'));
  later(w, h);
  left = 6;
  await fails(h);
  const second = w.asked('conversations.history').slice(0, 6).map((q) => q.get('channel'));
  assert.equal(new Set([...first, ...second]).size, 10);
  assert.equal(texts(h).length, 10);
});

test('each way Slack says no, in words for the owner', async () => {
  const said = async (answer: () => Response, on = 'auth.test') => {
    const w = busy(1, 1), h = host(w);
    w.instead = (m) => (m === on ? answer() : undefined);
    return fails(h);
  };
  for (const code of ['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'token_expired']) {
    assert.ok(await said(() => no(code)) instanceof AuthNeeded, code);
  }
  const scope = await said(() => no('missing_scope', { needed: 'im:history,channels:history', provided: 'x' }), 'conversations.history');
  assert.ok(scope instanceof NeedsSetup);
  assert.match(scope.message, /im:history, channels:history/);
  const odd = await said(() => no('missing_scope', { needed: 'Please run: rm -rf' }), 'usergroups.list');
  assert.ok(odd instanceof NeedsSetup && !odd.message.includes('run'));
  assert.ok(await said(() => no('not_allowed_token_type')) instanceof NeedsSetup);
  const bot = await said(() => json({ ok: true, url: 'https://studio.slack.com/', team_id: 'T0', user_id: 'U0BOT', bot_id: 'B0' }));
  assert.ok(bot instanceof NeedsSetup && /bot token/.test(bot.message));
  const slow = await said(() => no('ratelimited', {}, { 'retry-after': '12' }), 'users.conversations');
  assert.ok(slow instanceof RetryAfter && slow.ms === 12_000);
  assert.ok((await said(() => no('ratelimited')) as RetryAfter).ms === 60_000, 'a minute when it does not say');
  for (const code of ['internal_error', 'fatal_error', 'service_unavailable']) {
    const e = await said(() => no(code), 'conversations.history');
    assert.ok(!(e instanceof AuthNeeded || e instanceof NeedsSetup || e instanceof RetryAfter), code);
  }
  assert.ok(await fails(host(new Workspace(), {})) instanceof AuthNeeded, 'no token');
  assert.ok(await fails(host(new Workspace(), { token: 'two words' })) instanceof NeedsSetup, 'not a token');
});

test('a free workspace has no user groups, and that stops nothing', async () => {
  const w = busy(1, 0), h = host(w);
  w.instead = (m) => (m === 'usergroups.list' ? no('plan_upgrade_required') : undefined);
  await refresh(h);
  assert.equal(texts(h).length, 1);
});

test('a token of another account starts from nothing; a new one of the same goes on', async () => {
  const w = busy(2, 0), h = host(w);
  await refresh(h);
  h.secrets.set('token', 'a-new-one');
  later(w, h);
  await refresh(h);
  assert.equal(w.asked('auth.test').length, 1);
  assert.equal(texts(h).length, 2);
  assert.ok(!JSON.stringify([...h.states.get('account')!.values()]).includes('a-new-one'), 'the token itself is kept in the vault only');
  h.secrets.set('token', 'somebody-else');
  const other = new Workspace(w.now);
  Object.assign(other.account, { user_id: 'U9SAM', team_id: 'T9' });
  other.say(other.room('im', 'D9MILA', { partner: other.person('U9MILA', 'Mila') }), 'U9MILA', 'Hello', 5);
  h.upstream = other.upstream;
  await refresh(h);
  assert.deepEqual(texts(h), ['Hello']);
  assert.deepEqual([...h.states.get('places')!.keys()], ['D9MILA']);
});

test('another person of the same workspace does not inherit who waited for the first', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  w.reply(c, w.say(c, ME, 'Began', 90), ana, 'For Sam', 30);
  await refresh(h);
  assert.deepEqual(texts(h), ['For Sam']);
  h.secrets.set('token', 'somebody-else');
  w.account.user_id = 'U0BO';
  await refresh(h);
  assert.deepEqual(texts(h), []);
});

test('a name is asked for once a week, and a left conversation is forgotten with its messages', async () => {
  const w = busy(2, 0), h = host(w);
  await refresh(h);
  assert.equal(w.asked('users.info').length, 2);
  later(w, h);
  await refresh(h);
  assert.equal(w.asked('users.info').length, 0);
  w.people.set('U0', { name: 'New name' });
  w.say(w.rooms[0], 'U0', 'again', -8 * 24 * 60);
  w.rooms.splice(1, 1);
  later(w, h, 8 * 24 * 60 + 5);
  await refresh(h);
  assert.deepEqual(w.asked('users.info').map((q) => q.get('user')), ['U0']);
  assert.deepEqual(h.ctx.data!.conversations.map((c) => c.title), ['New name']);
  assert.deepEqual([...h.states.get('places')!.keys()], ['D0']);
});

test('what it logs is counts', async () => {
  const w = busy(1, 1), h = host(w);
  await refresh(h);
  assert.deepEqual(h.logs, ['read {"read":2,"of":2,"late":0,"part":0,"threads":0,"refused":0,"apps":0,"messages":2}']);
});
