// Threads, which Slack tells least about: which are followed, how their replies are found, and that none keeps the others out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RetryAfter } from '@fleet/plugin-kit';
import slack from './index.ts';
import { cardOf, DAY, fails, host, later, NOBODY, NOT_ALL, refresh, texts } from './round.testkit.ts';
import { ME, no, NOW, Workspace } from './workspace.testkit.ts';

test('threads that do not fit in a round are said, and not forgotten when Slack cuts it short', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  for (let i = 0; i < 25; i++) { const t = w.say(c, ME, 'Mine', 900 - i); w.reply(c, t, ana, 'Yes', 500 - i); w.reply(c, t, ME, 'Good', 400 - i); }
  await refresh(h);
  assert.deepEqual([cardOf(h).headline, cardOf(h).coverage], [NOT_ALL, 'Read the one conversation. 5 threads still to read']);
  later(w, h);
  await refresh(h);
  assert.equal(cardOf(h).headline, NOBODY);

  const v = new Workspace(), g = host(v), bo = v.person('U0BO', 'Bo'), d = v.room('channel', 'C0OLD', { name: 'old' });
  const old = v.say(d, bo, 'Plans', 5 * 24 * 60, { subscribed: true });
  v.reply(d, old, bo, `<@${ME}> hello?`, 4 * 24 * 60);
  v.say(d, bo, 'talk', 10);
  let answer = () => new Response('', { status: 429 });
  v.instead = (m) => (m === 'conversations.replies' ? answer() : undefined);
  assert.ok(await fails(g) instanceof RetryAfter);
  answer = () => no('no_permission');
  for (let i = 0; i < 2; i++) { later(v, g); await refresh(g); }
  assert.equal(cardOf(g).coverage, 'Read the one conversation. 1 thread still to read', 'though its first message was not read again');
  v.instead = () => undefined;
  await refresh(g);
  assert.deepEqual(texts(g), ['@you hello?']);
});

test('an answer also sent to the channel does not hide what is said in its thread after it', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  const asked = w.say(c, ME, 'The 10th?', 3 * 24 * 60);
  w.reply(c, asked, ana, 'Yes', 60, { subtype: 'thread_broadcast' });
  await refresh(h);
  assert.deepEqual(texts(h), ['Yes']);
  await slack.actions!.seen.run(h.ctx, { card: 'waiting', item: null, at: h.clock.now });
  later(w, h);
  w.reply(c, asked, ana, 'Or the 12th?', 1);
  for (let i = 0; i < 2; i++) { await refresh(h); later(w, h); }
  assert.deepEqual(texts(h), ['Or the 12th?']);
});

test('threads where somebody waits for days leave their turn to the others', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  const asked = w.say(c, ME, 'Who can come?', 3 * 24 * 60);
  for (let i = 0; i < 25; i++) w.reply(c, w.say(c, ME, `Done ${i}`, 2 * 24 * 60 - i), ana, 'Thanks!', 2 * 24 * 60 - 60 - i);
  w.say(c, ana, 'talk', 5);
  for (let i = 0; i < 3; i++) { await refresh(h); later(w, h); }
  w.reply(c, asked, ana, 'I can, but tell me today', 1);
  for (let i = 0; i < 2; i++) { await refresh(h); later(w, h); }
  assert.ok(texts(h).includes('I can, but tell me today'));
});

test('an answer to the owner in a thread they joined when it was days old is found within the hour', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), bo = w.person('U0BO', 'Bo'), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  const began = w.say(c, ana, 'The order', 50 * 60);
  w.reply(c, began, bo, 'Nearly there', 49 * 60);
  began.subscribed = false;
  w.say(c, bo, 'talk', 5);
  await refresh(h);
  later(w, h);
  w.reply(c, began, ME, 'What is missing?', 1);
  w.reply(c, began, ana, 'Your name: will you sign today?', 0.5);
  await refresh(h);
  later(w, h, 58);
  await refresh(h);
  assert.deepEqual(texts(h), ['Your name: will you sign today?']);
});

test('what is read late waits, though the owner saw what was said after it', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), d = w.room('im', 'D0ANA', { partner: ana });
  const old = w.say(d, ana, 'The price', 3 * 24 * 60);
  w.reply(d, old, ME, 'Looking at it', 3 * 24 * 60 - 5);
  w.say(d, ME, 'Good night', 600);
  await refresh(h);
  later(w, h);
  w.reply(d, old, ana, 'Can you confirm it?', 2);
  w.say(d, ana, 'Good morning!', 1);
  // This round does not get to the thread.
  w.instead = (m) => (m === 'conversations.replies' ? no('internal_error') : undefined);
  await refresh(h).catch(() => undefined);
  assert.deepEqual(texts(h), ['Good morning!']);
  h.clock.now = new Date(h.clock.now.getTime() + 30_000);
  await slack.actions!.seen.run(h.ctx, { card: 'waiting', item: null, at: h.clock.now });
  assert.deepEqual(texts(h), []);
  w.instead = () => undefined;
  for (let i = 0; i < 2; i++) { later(w, h); await refresh(h); assert.deepEqual(texts(h), ['Can you confirm it?'], 'also when it is read again'); }
});

test('a thread longer than a round reads is said, and gone on with; with too many to follow, the owner\'s own stay, and those where somebody waits', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  w.most = 2;
  const began = w.say(c, ME, 'Began', 90);
  for (const [i, who] of [ana, ana, ME, ana].entries()) w.reply(c, began, who, `${i}`, 80 - i);
  await refresh(h);
  assert.deepEqual([texts(h), cardOf(h).headline, cardOf(h).coverage], [[], NOT_ALL, 'Read the one conversation. 1 thread still to read']);
  later(w, h);
  await refresh(h);
  assert.deepEqual(texts(h), ['3']);
  w.most = 200;
  const hers = w.say(c, ana, 'Hers', 70);
  w.reply(c, hers, ana, `<@${ME}> can you?`, 65);
  later(w, h);
  await refresh(h);
  assert.deepEqual(texts(h), ['3', '@you can you?']);
  for (let i = 0; i < 1010; i++) w.reply(c, w.say(c, ana, 'Hers', 60), ana, 'More', 30);
  for (let i = 0; i < 3; i++) { later(w, h); await refresh(h); }
  const followed = h.states.get('threads')!;
  assert.deepEqual([followed.size, followed.has(`C0PLAN/${began.ts}`), followed.has(`C0PLAN/${hers.ts}`)], [1000, true, true]);
});

test('the first answer to what the owner wrote in a channel is found days later, when nothing else tells of it', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  const asked = w.say(c, ME, 'Who can do the demo?', 10);
  await refresh(h);
  assert.equal(w.asked('conversations.replies').length, 0, 'while its history is read it costs nothing');
  later(w, h, 2 * 24 * 60);
  w.say(c, ana, 'Other talk', 5);
  await refresh(h);
  w.reply(c, asked, ana, 'I can', -1);
  later(w, h);
  await refresh(h);
  assert.deepEqual(texts(h), ['I can']);
});

test('where Slack does not say that the owner is in a thread, the thread is asked: of who wrote in it a history names five', async () => {
  const w = new Workspace(), h = host(w), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  const people = [1, 2, 3, 4, 5].map((i) => w.person(`U${i}P`, `Person ${i}`)), first = w.say(c, people[0], 'Ideas?', 300);
  for (const p of people) w.reply(c, first, p, 'One', 200);
  w.reply(c, first, ME, 'Mine', 100);
  w.reply(c, first, people[1], 'How do you mean?', 50);
  assert.ok(!first.reply_users!.includes(ME));
  await refresh(h);
  assert.deepEqual(texts(h), ['How do you mean?']);
  later(w, h);
  await refresh(h);
  assert.equal(w.asked('conversations.replies').length, 1, 'the one where somebody waits');
});

test('a reply in a thread from days ago is found, though no history tells of it', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  const began = w.say(c, ME, 'Began', 5 * 24 * 60);
  w.reply(c, began, ana, 'early', 4 * 24 * 60);
  w.say(c, ana, 'other talk', 10);
  await refresh(h);
  assert.deepEqual(texts(h), ['early']);
  w.reply(c, began, ME, 'answered', 5);
  later(w, h);
  await refresh(h);
  assert.deepEqual(texts(h), []);
  w.reply(c, began, ana, 'late', -2);
  later(w, h);
  await refresh(h);
  assert.deepEqual(texts(h), ['late']);
  const oldest = w.asked('conversations.history')[0].get('oldest')!;
  assert.ok(Number(oldest) > Number(began.ts), 'its first message was not read again');
});

test('a name in somebody else\'s thread is found by what its first message tells, and followed from then on', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), bo = w.person('U0BO', 'Bo'), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  const theirs = w.say(c, ana, 'Between us', 5 * 60, { subscribed: false });
  w.reply(c, theirs, bo, 'Sure', 4 * 60);
  await refresh(h);
  assert.deepEqual([texts(h), w.asked('conversations.replies').length], [[], 0], 'nothing in it is the owner\'s business');
  w.reply(c, theirs, bo, `<@${ME}> what do you say?`, 1);
  theirs.subscribed = true; // Slack follows a thread for whoever is named in it.
  later(w, h);
  await refresh(h);
  assert.deepEqual(texts(h), ['@you what do you say?']);
  w.reply(c, theirs, ME, 'Yes', -2);
  later(w, h);
  await refresh(h);
  assert.deepEqual(texts(h), []);
});

test('when a history says nothing of a thread but that it is one, the owner\'s own are still read', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  const began = w.say(c, ME, 'Began', 90);
  const bare = () => { for (const k of ['reply_users', 'latest_reply', 'reply_count'] as const) delete began[k]; };
  w.reply(c, began, ana, 'one', 30);
  bare();
  await refresh(h);
  assert.deepEqual(texts(h), ['one']);
  w.reply(c, began, ana, 'two', -1);
  bare();
  later(w, h);
  await refresh(h);
  assert.deepEqual(texts(h), ['one', 'two']);
  const theirs = w.say(c, ana, 'She began', 80, { subscribed: true });
  w.reply(c, theirs, ME, 'I was there', 70);
  w.reply(c, theirs, ana, 'three', 60);
  for (const k of ['reply_users', 'latest_reply', 'reply_count'] as const) delete theirs[k];
  later(w, h);
  await refresh(h);
  assert.deepEqual(texts(h).sort(), ['one', 'three', 'two'], 'where they wrote is seen in the thread itself');
});

test('what a thread said is kept even when its conversation is refused', async () => {
  const w = new Workspace(), h = host(w), ana = w.person('U0ANA', 'Ana'), c = w.room('channel', 'C0PLAN', { name: 'plan' });
  const began = w.say(c, ME, 'Began', 90);
  w.reply(c, began, ana, 'one', 30);
  await refresh(h);
  w.reply(c, began, ana, 'two', 1);
  w.instead = (m) => (m === 'conversations.history' ? no('no_permission') : undefined);
  later(w, h);
  await fails(h);
  assert.deepEqual(texts(h), ['one', 'two']);
});
