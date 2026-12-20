// A workspace in which things happen at random, read by rounds that Slack cuts short and by hubs that restart: once it is
// left in peace, who waits is exactly who waits when everything in it is looked at, and nothing is claimed before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCards, fakeHost, type FakeHost } from '@fleet/plugin-kit/testing';
import { waitingIn } from '@fleet/plugin-kit/chat';
import slack from './index.ts';
import type { Data } from './model.ts';
import { ME, no, Workspace, type Msg, type Room } from './workspace.testkit.ts';

const named = (m: Msg) => m.text!.includes(`<@${ME}>`);
const reacted = (m: Msg) => m.reactions?.some((r) => r.users.includes(ME)) === true;
const begins = (m: Msg) => !m.thread_ts || m.thread_ts === m.ts;

/** The rule of the README, over every message there is. */
function whoWaits(w: Workspace): string[] {
  return w.rooms.flatMap((r) => {
    const all = [...r.messages].sort((a, b) => Number(a.ts) - Number(b.ts)), open = all.filter(begins);
    const spoke = Math.max(0, ...open.filter((m) => m.user === ME).map((m) => Number(m.ts)));
    const after = (list: Msg[], apart = true) => [...Map.groupBy(list.slice(list.findLastIndex((m) => m.user === ME) + 1), (m) => (apart ? m.user : '')).values()]
      .flatMap((one) => one.slice(one.findLastIndex(reacted) + 1));
    const waits = r.kind === 'im' ? after(all, false) : open.flatMap((first) => {
      const thread = all.filter((m) => m === first || m.thread_ts === first.ts), theirs = thread.some((m) => m.user === ME);
      return after(thread).filter((m) => (m === first ? named(m) && Number(m.ts) > spoke : theirs || named(m)));
    });
    return waits.map((m) => `${r.id} ${m.ts}`);
  }).sort();
}

test('who waits is who waits, whatever happened on the way', async () => {
  let seed = 0, checks = 0;
  const chance = () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
  const pick = <T>(list: readonly T[]): T => list[Math.floor(chance() * list.length)];
  for (let week = 1; week <= 60; week++) {
    seed = week * 7919;
    const w = new Workspace();
    w.most = pick([9, 200]);
    const people = ['U1ANA', 'U2BO', 'U3CY'].map((id) => w.person(id, id));
    const rooms: Room[] = [
      w.room('im', 'D1', { partner: people[0] }), w.room('im', 'D2', { partner: people[1] }), w.room('mpim', 'G1', { name: 'mpdm-ana--bo--sam-1' }),
      w.room('channel', 'C1'), w.room('channel', 'C2'),
    ];
    const happens = (ago: number) => {
      const r = pick(rooms), who = chance() < 0.25 ? ME : pick(people), text = chance() < 0.3 ? `<@${ME}> x` : 'y';
      const what = chance(), first = pick(r.messages.filter(begins)), now = w.now.getTime() / 1000 - ago * 60;
      if (what < 0.5 || !first) w.say(r, who, text, ago);
      else if (what < 0.85) {
        if (Number(first.ts) < now) {
          w.reply(r, first, who, text, ago, chance() < 0.3 ? { subtype: 'thread_broadcast' } : {});
          first.subscribed = r.messages.some((m) => (m === first || m.thread_ts === first.ts) && (m.user === ME || named(m)));
        }
      } else {
        const m = r.messages.find((x) => `${r.id} ${x.ts}` === pick(whoWaits(w)));
        if (m) m.reactions = [{ name: 'ok', count: 1, users: [ME] }];
      }
    };
    const host = (data: Data | null): FakeHost<object, Data> =>
      fakeHost({ config: {}, hosts: ['slack.com'], secrets: { token: 't0ken' }, upstream: w.upstream, now: w.now, data });
    let h = host(null);
    const card = () => assertCards(slack, slack.cards([h.ctx], { now: h.ctx.now(), zone: 'UTC' }))[0];
    for (let i = 0; i < 35; i++) happens(1 + Math.floor(chance() * 5 * 24 * 60));
    for (let round = 1; round <= 9; round++) {
      let left = chance() < 0.4 ? Math.floor(chance() * 12) : Infinity;
      const failure = pick([() => new Response('', { status: 429 }), () => new Response('', { status: 500 }), () => no('internal_error')]);
      w.instead = () => (left-- > 0 ? undefined : failure());
      await slack.refresh!(h.ctx).catch(() => undefined);
      if (h.ctx.data) card();
      if (chance() < 0.3) { const { states } = h; h = host(h.ctx.data); for (const [k, v] of states) h.states.set(k, v); }
      if (round % 3 === 0) {
        w.instead = () => undefined;
        // Within the hour a conversation is read again from a week ago, which tells of every thread.
        w.now = h.clock.now = new Date(h.clock.now.getTime() + 3_600_000);
        for (let i = 0; i < 8; i++) { w.now = h.clock.now = new Date(h.clock.now.getTime() + 60_000); await slack.refresh!(h.ctx); }
        const said = waitingIn(h.ctx.data!).flatMap((x) => x.messages.map((m) => `${m.conversation} ${m.id}`)).sort();
        assert.deepEqual(said, whoWaits(w), `week ${week}, round ${round}`);
        assert.equal(card().coverage, 'Read all 5 conversations');
        checks++;
      }
      w.now = h.clock.now = new Date(h.clock.now.getTime() + 180_000 + Math.floor(chance() * 3_600_000));
      for (let i = 0; i < 6; i++) happens(0);
    }
  }
  assert.equal(checks, 180);
});
