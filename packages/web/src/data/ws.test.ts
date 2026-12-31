// The page's socket against one made here: a dead one is found by asking over it, never by asking the hub another way, and
// old state never passes for live. A hub from before `ping` is still only asked over http.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent } from '@fleet/protocol';

class Socket extends EventTarget {
  static readonly OPEN = 1;
  static all: Socket[] = [];
  /** 0: a silent network takes each attempt, which neither opens nor fails. */
  static begins = 1;
  readyState = Socket.begins;
  sent: string[] = [];
  /** The keys that went over it. */
  keys = '';
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor() { super(); Socket.all.push(this); }
  send(d: string): void { const m = JSON.parse(d) as { t: string; data?: string }; this.sent.push(m.t); if (m.t === 'input') this.keys += m.data; }
  close(): void { this.readyState = 3; }
  say(m: object): void { this.onmessage?.({ data: JSON.stringify(m) }); }
}
const FLEET = { t: 'fleet', nodes: [], accounts: [], sessions: [], events: [], suggestions: [] };

async function page(t: { after(f: () => void): void }) {
  const asked: string[] = [];
  let hub = 200;
  const on = new EventTarget();
  Object.assign(globalThis, { WebSocket: Socket, location: { protocol: 'http:', host: 'x' }, window: on, document: Object.assign(new EventTarget(), { hidden: false }), fetch: async (u: string) => { asked.push(u); return { status: hub }; } });
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 });
  const { wsManager } = await import('./ws.ts');
  Socket.all = [];
  Socket.begins = 1;
  wsManager.start();
  t.after(() => { wsManager.stop(); mock.timers.reset(); });
  const open = (greets = true) => { const s = Socket.all.at(-1)!; s.onopen!(); if (greets) s.say(FLEET); return s; };
  return { asked, wsManager, open, sick: () => { hub = 502; }, look: (hidden = false) => { Object.assign(document, { hidden }); document.dispatchEvent(new Event('visibilitychange')); }, wait: async (ms: number) => { for (let i = 0; i < ms; i += 500) { mock.timers.tick(500); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); } } };
}

test('a socket that died without a word: looked at again, five seconds later the page says the hub is away, and dials anew', async (t) => {
  const p = await page(t);
  const s = p.open();
  assert.deepEqual(s.sent, ['ping'], 'asked once as it opens, to know that this hub answers');
  s.say({ t: 'pong' });
  p.look();
  assert.deepEqual(s.sent, ['ping', 'ping']);
  await p.wait(4500);
  assert.equal(p.wsManager.getState().connected, true);
  await p.wait(1000);
  assert.equal(p.wsManager.getState().connected, false, 'the hub itself would have answered over http');
  assert.ok(p.wsManager.getState().asOf);
  await p.wait(1500);
  assert.equal(Socket.all.length, 2);
  // The old one waking up says nothing to anybody.
  p.open();
  s.say({ ...FLEET, sessions: [{ id: 'old' }] });
  assert.deepEqual(p.wsManager.getState().sessions, []);
});

test('a quiet socket is asked by itself after a while, and any word over it is an answer', async (t) => {
  const p = await page(t);
  const s = p.open();
  s.say({ t: 'pong' });
  await p.wait(18_000);
  assert.deepEqual(s.sent, ['ping', 'ping']);
  s.say({ t: 'hub', hub: null });
  await p.wait(14_000);
  assert.equal(p.wsManager.getState().connected, true);
  assert.equal(p.asked.length, 0);
});

test('a socket that never greeted is dead; a hub that greets and never answers is an older one, asked over http', async (t) => {
  const p = await page(t);
  p.open(false);
  p.look();
  await p.wait(5000);
  assert.equal(p.wsManager.getState().connected, false);
  await p.wait(1500);
  p.open();
  p.asked.length = 0;
  p.look();
  await p.wait(6000);
  assert.deepEqual([p.wsManager.getState().connected, p.asked], [true, ['/api/me']]);
  p.sick();
  p.look();
  await p.wait(500);
  assert.equal(p.wsManager.getState().connected, false);
});

test('a suggestion that is being sent keeps its place among the others, and one that was answered goes', async (t) => {
  const p = await page(t);
  const s = p.open(), suggestion = (id: number, status: string) => ({ id, sessionId: 's', text: String(id), status, createdAt: '' });
  const shown = () => p.wsManager.getState().suggestions.map((x) => [x.id, x.status]);
  s.say({ ...FLEET, suggestions: [suggestion(1, 'pending'), suggestion(2, 'pending')] });
  s.say({ t: 'suggestion', suggestion: suggestion(1, 'sending') });
  assert.deepEqual(shown(), [[1, 'sending'], [2, 'pending']]);
  s.say({ t: 'suggestion', suggestion: suggestion(3, 'pending') });
  s.say({ t: 'suggestion', suggestion: suggestion(1, 'sent') });
  assert.deepEqual(shown(), [[2, 'pending'], [3, 'pending']]);
});

test('the page holds each session\'s domain and the domains\' names as the hub has them now; a hub without any leaves none (A-14)', async (t) => {
  const p = await page(t);
  const s = p.open(), bakery = { id: 'bakery', name: 'The bakery' };
  s.say({ ...FLEET, sessions: [{ id: 's', domain: 'default' }], domains: [bakery] });
  s.say({ t: 'session', session: { id: 's', domain: 'bakery' } });
  assert.deepEqual([p.wsManager.getState().domains, p.wsManager.getState().sessions], [[bakery], [{ id: 's', domain: 'bakery' }]]);
  s.say(FLEET);
  assert.equal(p.wsManager.getState().domains, undefined);
});

test('H-9: the page holds the decision cards a hub greets it with after the fleet and each as it changes, drops one neither open nor waiting to be heard, and drops them all when a hub greets without them', async (t) => {
  const p = await page(t);
  const s = p.open();
  const card = (id: string, over: object = {}) => ({ id, what: id, state: 'open', ...over });
  const shown = () => p.wsManager.getState().cards.map((c) => [c.id, c.state, c.told]);
  s.say({ t: 'cards', cards: [card('a'), card('b', { state: 'answered', told: 'told' }), card('c', { state: 'answered', told: 'waiting' })] });
  assert.deepEqual(shown(), [['a', 'open', undefined], ['c', 'answered', 'waiting']]);
  s.say({ t: 'card', card: card('d') });
  s.say({ t: 'card', card: card('a', { state: 'answered', told: 'waiting' }) });
  assert.deepEqual(shown(), [['a', 'answered', 'waiting'], ['c', 'answered', 'waiting'], ['d', 'open', undefined]], 'in its place');
  s.say({ t: 'card', card: card('a', { state: 'answered', told: 'told' }) });
  s.say({ t: 'card', card: card('c', { state: 'answered', told: 'lost' }) });
  assert.deepEqual(shown(), [['d', 'open', undefined]], 'heard, or never to be: it goes');
  // The hub answers again, with the fleet first: its cards follow in their own message.
  s.say(FLEET);
  await p.wait(2500);
  assert.deepEqual(shown(), [['d', 'open', undefined]], 'they may still come');
  s.say({ t: 'cards', cards: [card('d'), card('e')] });
  await p.wait(1000);
  assert.deepEqual(shown().map(([id]) => id), ['d', 'e'], 'they came: nothing goes');
  // An older release, or a hub with them switched off, greets with the fleet alone.
  s.say(FLEET);
  await p.wait(3000);
  assert.deepEqual(p.wsManager.getState().cards, []);
});

test('H-9 AC-1: the page knows when the hub has said all it greets with: its plugins and its cards, or three seconds for a hub that has none', async (t) => {
  const p = await page(t);
  const seen = p.wsManager;
  // The tests before this one had the same page: it starts anew.
  seen.stop();
  seen.start();
  const s = p.open();
  s.say({ t: 'plugins', plugins: [] });
  assert.equal(seen.getState().greeted, false, 'the cards are still to come');
  s.say({ t: 'cards', cards: [] });
  assert.equal(seen.getState().greeted, true);
  s.say(FLEET);
  assert.equal(seen.getState().greeted, true, 'a hub that answers again finds a page that is read already');

  // The owner is asked to log in again: the page stops, and starts anew.
  seen.stop();
  seen.start();
  p.open().say({ t: 'plugins', plugins: [] });
  assert.equal(seen.getState().greeted, false, 'nobody has read this one: its cards are still to come');
  seen.stop();
  await p.wait(3500);
  assert.equal(seen.getState().greeted, false, 'nothing of the page before it runs on');
  seen.start();
  p.open();
  await p.wait(2500);
  assert.equal(seen.getState().greeted, false);
  await p.wait(500);
  assert.equal(seen.getState().greeted, true, 'a hub that has neither');
});

test('H-21 AC-1: each time the page is seen again it is told anew what waits: until the hub answered, over the same socket or, where that died, a new one', async (t) => {
  const p = await page(t);
  const seen = p.wsManager, greeted = () => seen.getState().greeted;
  seen.stop();
  seen.start();
  const s = p.open();
  assert.equal(greeted(), false);
  s.say({ t: 'pong' });
  assert.equal(greeted(), true, 'the hub answers in order: all its greeting came before that');
  const away = async (ms: number) => { p.look(true); await p.wait(ms); p.look(); };
  await away(500);
  assert.deepEqual([greeted(), seen.getState().glanced, seen.getState().returns], [false, true, 1], 'a glance at something else');
  s.say({ t: 'pong' });
  assert.equal(greeted(), true);
  await away(62_000);
  assert.deepEqual([greeted(), seen.getState().glanced, seen.getState().returns], [false, false, 2]);
  s.say({ t: 'card', card: { id: 'c', what: 'of the night', state: 'open' } });
  assert.equal(greeted(), false, 'one of the things it missed: more may come');
  s.say({ t: 'pong' });
  assert.equal(greeted(), true);
  // Asked as the page was left, and answered as it is seen again: from before what came since.
  await p.wait(18_000);
  await away(1000);
  s.say({ t: 'pong' });
  assert.equal(greeted(), false, 'the answer to the question from before');
  s.say({ t: 'pong' });
  assert.equal(greeted(), true);
  p.look();
  assert.equal(greeted(), true, 'nobody left it: the network is back, or a browser says it twice');
  s.say({ t: 'pong' });
  // The socket died in the pocket: that is found after five seconds, and the next one is a second later.
  await away(62_000);
  await p.wait(6500);
  assert.equal(Socket.all.length, 3);
  assert.deepEqual([seen.getState().connected, greeted()], [false, false]);
  const next = p.open();
  assert.equal(greeted(), false, 'its cards are still to come');
  next.say({ t: 'plugins', plugins: [] });
  next.say({ t: 'cards', cards: [] });
  assert.equal(greeted(), true);
  // It closed while nobody looked, and the hub stays away for longer than any answer takes.
  p.look(true);
  await p.wait(62_000);
  next.readyState = 3;
  next.onclose!({ code: 1006 });
  p.look();
  await p.wait(20_000);
  assert.equal(greeted(), false, 'nothing was told yet');
  while (Socket.all.at(-1)!.readyState === 3) await p.wait(500); // the last attempt was given up: until there is a new one
  p.open().say({ t: 'pong' });
  assert.equal(greeted(), true);
});

test('H-21 AC-1: seen again, only the answer to what was asked since says that the socket lives: five quiet seconds without it and there is a new one, however much was on its way before, also where the page was left while it asked by itself', async (t) => {
  const p = await page(t), seen = p.wsManager, at = () => [seen.getState().connected, seen.getState().greeted, Socket.all.length];
  seen.stop();
  seen.start();
  p.open().say({ t: 'pong' });
  const n = Socket.all.length, back = async (ms: number) => { p.look(true); await p.wait(ms); p.look(); };
  await back(2000);
  // A slow network brings what was on its way first: each word of it gives the answer five seconds more.
  for (let i = 0; i < 4; i++) { await p.wait(4000); Socket.all.at(-1)!.say({ t: 'hub', hub: null }); assert.deepEqual(at(), [true, false, n]); }
  Socket.all.at(-1)!.say({ t: 'pong' });
  assert.deepEqual(at(), [true, true, n]);
  await p.wait(6000);
  assert.deepEqual(at(), [true, true, n], 'answered: nothing waits for more');
  await back(2000);
  Socket.all.at(-1)!.say({ t: 'hub', hub: null });
  await p.wait(4500);
  assert.deepEqual(at(), [true, false, n]);
  await p.wait(500);
  assert.deepEqual(at(), [false, false, n], 'it died in the pocket');
  await p.wait(1500);
  assert.deepEqual(at(), [false, false, n + 1]);
  p.open().say({ t: 'pong' });
  assert.deepEqual(at(), [true, true, n + 1]);
  // Left within the moment that its own question takes: what it asks as it is seen again has as long as any.
  const last = Socket.all.at(-1)!, asks = async () => { for (const were = last.sent.length; last.sent.length === were;) await p.wait(500); };
  await asks();
  await back(4000);
  await p.wait(3000);
  assert.deepEqual(at(), [true, false, n + 1]);
  last.say({ t: 'pong' });
  last.say({ t: 'pong' });
  assert.deepEqual(at(), [true, true, n + 1]);
  // And dead since: the answer to the one from before is its last word.
  await asks();
  await back(1000);
  last.say({ t: 'pong' });
  await p.wait(5000);
  assert.deepEqual(at(), [false, false, n + 1]);
});

test('H-21 AC-1: looked at again and again for less than that, a page over a dead socket still knows it five seconds after the first of these returns', async (t) => {
  const p = await page(t), s = p.open(), at = () => [p.wsManager.getState().connected, Socket.all.length];
  s.say({ t: 'pong' });
  await p.wait(2000);
  p.look(true);
  await p.wait(1000);
  p.look();
  await p.wait(3000);
  p.look(true);
  await p.wait(1000);
  p.look();
  await p.wait(500);
  assert.deepEqual(at(), [true, 1]);
  await p.wait(500);
  assert.deepEqual(at(), [false, 1]);
  await p.wait(1500);
  assert.deepEqual(at(), [false, 2]);
  // Where it lives, only the answer to what was asked since the last return says that all is told.
  const next = p.open();
  next.say({ t: 'pong' });
  for (let i = 0; i < 2; i++) { p.look(true); await p.wait(500); p.look(); }
  next.say({ t: 'pong' });
  assert.equal(p.wsManager.getState().greeted, false);
  next.say({ t: 'pong' });
  assert.equal(p.wsManager.getState().greeted, true);
});

test('H-21 AC-1: a page opened in a tab behind is told anew as it is first seen', async (t) => {
  const p = await page(t);
  p.wsManager.stop();
  p.look(true);
  p.wsManager.start();
  const s = p.open();
  s.say({ t: 'pong' });
  await p.wait(8000);
  assert.equal(p.wsManager.getState().greeted, true);
  p.look();
  assert.equal(p.wsManager.getState().greeted, false);
  s.say({ t: 'pong' });
  assert.equal(p.wsManager.getState().greeted, true);
});

test('come back to where the hub is older and answers over http alone, the page waits ten seconds at most', async (t) => {
  const p = await page(t);
  p.wsManager.stop();
  p.wsManager.start();
  p.open();
  await p.wait(3000);
  assert.equal(p.wsManager.getState().greeted, true);
  p.look(true);
  await p.wait(62_000);
  p.look();
  await p.wait(9500);
  assert.deepEqual([p.wsManager.getState().connected, p.wsManager.getState().greeted], [true, false]);
  await p.wait(500);
  assert.equal(p.wsManager.getState().greeted, true);
});

test('the hub is back with an older log than the page had (a backup restored): the page knows it by the events it greets with, each time, and up to which one both have; not where they go on, or begin later', async (t) => {
  const evs = (day: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => ({ id: from + k, at: day, kind: 'x' }) as FleetEvent);
  await page(t);
  const { wentBack } = await import('./ws.ts'), at = Date.now();
  assert.deepEqual([[], evs('mon', 1, 9), evs('mon', 5, 12), evs('mon', 30, 40)].map((now) => wentBack(null, evs('mon', 1, 9), now)), [null, null, null, null]);
  assert.deepEqual(wentBack(null, evs('mon', 1, 9), evs('mon', 1, 6)), { times: 1, to: 6, at });
  assert.deepEqual(wentBack({ times: 1, to: 6, at: 1 }, evs('mon', 1, 9), [...evs('mon', 4, 6), ...evs('tue', 7, 20)]), { times: 2, to: 6, at });
  assert.deepEqual(wentBack(null, evs('mon', 1, 9), evs('tue', 7, 20)), { times: 1, to: 6, at }, 'it does not reach back to one both have');
  assert.deepEqual(wentBack(null, evs('mon', 1, 9), [...evs('mon', 1, 4), ...evs('mon', 6, 9)]), { times: 1, to: 9, at });
});

test('an attempt to connect that a silent network took is given up after a few seconds, each after it has longer', async (t) => {
  const p = await page(t);
  p.wsManager.stop();
  Socket.all = [];
  Socket.begins = 0;
  p.wsManager.start();
  const begun: number[] = [];
  for (let at = 500, n = 1; at <= 100_000; at += 500) { await p.wait(500); if (Socket.all.length > n) { n = Socket.all.length; begun.push(at); } }
  assert.deepEqual(begun.map((at) => Math.round(at / 2000) * 2000), [4000, 12_000, 28_000, 44_000, 60_000, 76_000, 92_000], String(begun));
});

for (const takes of [2000, 4500, 9000, 15_000]) {
  test(`on a network where a socket takes ${takes / 1000} s to open the page gets there, and the next time at once`, async (t) => {
    const p = await page(t);
    p.wsManager.stop();
    Socket.all = [];
    Socket.begins = 0;
    p.wsManager.start();
    // Each opens that long after it was begun, unless it was given up by then.
    const begun = new Map<Socket, number>();
    const live = async () => {
      for (let at = 0; at < 300_000; at += 500) {
        for (const s of Socket.all) { if (!begun.has(s)) begun.set(s, Date.now()); if (s.readyState === 0 && Date.now() - begun.get(s)! >= takes) { s.readyState = 1; s.onopen!(); s.say(FLEET); } }
        if (p.wsManager.getState().connected) return at;
        await p.wait(500);
      }
      return Infinity;
    };
    const first = await live();
    assert.ok(first <= (takes < 4000 ? takes : 3.5 * takes) + 500, `live after ${first} ms`);
    Socket.all.at(-1)!.onclose!({ code: 1006 });
    const again = await live();
    assert.ok(again <= takes + 2000, `live again after ${again} ms`);
  });
}

test('the owner looks at the page again, or the network is back: an attempt from before is given up at once for a new one, and live in a moment', async (t) => {
  const p = await page(t);
  p.open().onclose!({ code: 1006 });
  Socket.begins = 0;
  await p.wait(2000);
  const n = Socket.all.length;
  assert.equal(p.wsManager.getState().connected, false);
  for (let i = 0; i < 3; i++) p.look();
  assert.equal(Socket.all.length, n + 1, 'a phone says it two or three times at once: one attempt');
  Socket.all.at(-1)!.readyState = 1;
  p.open();
  assert.equal(p.wsManager.getState().connected, true);
});

test('keys typed while the hub is away are refused and said to be, also once it is back, until the owner goes on: no line with a hole is ever sent', async (t) => {
  const p = await page(t);
  const s = p.open();
  assert.equal(p.wsManager.type('s', 'echo '), true);
  s.say({ t: 'hub', hub: null });
  await p.wait(2000);
  s.onclose!({ code: 1006 });
  assert.equal(p.wsManager.getState().keysLost, null, 'the hub answered since: they arrived');
  assert.equal(p.wsManager.type('s', 'the quick'), false);
  assert.equal(p.wsManager.getState().keysLost, 's');
  await p.wait(1500);
  const back = p.open();
  assert.equal(p.wsManager.type('s', ' fox\r'), false, 'the Enter after a hole would run what is left of it');
  assert.deepEqual([back.keys, p.wsManager.getState().keysLost], ['', 's']);
  assert.equal(p.wsManager.type('other', 'y'), true, 'another session has its own');
  p.wsManager.goOn('s');
  assert.equal(p.wsManager.type('s', 'x'), true);
  assert.deepEqual([back.keys, p.wsManager.getState().keysLost], ['yx', null]);
});

test('keys on their way as the hub died count as lost, also where nobody hears it die', async (t) => {
  const p = await page(t);
  const s = p.open();
  s.say({ t: 'pong' });
  await p.wait(6000);
  assert.equal(p.wsManager.type('s', 'abc'), true);
  await p.wait(5500);
  assert.deepEqual([p.wsManager.getState().connected, p.wsManager.getState().keysLost], [false, 's'], 'asked at once whether it is there, not after fifteen quiet seconds');
  p.wsManager.goOn('s');
  await p.wait(1500);
  const next = p.open();
  p.wsManager.type('s', 'def');
  next.say({ t: 'hub', hub: null });
  next.onclose!({ code: 1006 });
  assert.equal(p.wsManager.getState().keysLost, 's', 'a word that came as they went says nothing of them');
});

test('H-10 AC-3: the page holds the rules that stand and those offered as the hub says them, and drops both when a hub greets without them', async (t) => {
  const p = await page(t);
  const s = p.open();
  const shown = () => { const { rules, offers } = p.wsManager.getState(); return [rules.map((r) => r.id), offers.map((o) => o.id)]; };
  s.say({ t: 'rules', rules: [{ id: 'a' }], offers: [{ id: 'b' }] });
  assert.deepEqual(shown(), [['a'], ['b']]);
  s.say(FLEET);
  s.say({ t: 'rules', rules: [], offers: [{ id: 'b' }] });
  await p.wait(3500);
  assert.deepEqual(shown(), [[], ['b']], 'taken back, and what it says now stays');
  s.say(FLEET);
  await p.wait(3500);
  assert.deepEqual(shown(), [[], []], 'an older release has none');
});

test('H-22 AC-6: the page knows that the hub told all that waits only from its answer: no clock says it, a look away or a lost socket takes it back, and a hub that never answers leaves it unsaid', async (t) => {
  const p = await page(t);
  const seen = p.wsManager, told = () => seen.getState().told;
  seen.stop();
  seen.start();
  const s = p.open();
  await p.wait(3500);
  assert.deepEqual([seen.getState().greeted, told()], [true, false], 'three seconds make a page whose cards keep their places, not one that was told');
  // What waits came late, over a link that stalled between two of the hub's words.
  s.say({ t: 'plugins', plugins: [] });
  s.say({ t: 'cards', cards: [] });
  assert.equal(told(), false, 'the hub ends its greeting itself');
  s.say({ t: 'pong' });
  assert.deepEqual([seen.getState().greeted, told()], [true, true]);
  s.say(FLEET);
  assert.equal(told(), true, 'what it says of the fleet later changes nothing of that');
  // Seen again after a look at something else: what came meanwhile may be on its way.
  p.look(true);
  await p.wait(500);
  p.look();
  assert.equal(told(), false);
  s.say({ t: 'pong' });
  assert.equal(told(), true);
  s.onclose!({ code: 1006 });
  assert.deepEqual([seen.getState().connected, told()], [false, false], 'the next socket is told anew');
  await p.wait(1500);
  const next = p.open();
  next.say({ t: 'plugins', plugins: [] });
  next.say({ t: 'cards', cards: [] });
  assert.deepEqual([seen.getState().connected, seen.getState().greeted, told()], [true, true, false], 'the page before it was read: this hub has not answered yet');
  // An older hub greets and never answers: ten seconds later nothing says that all was told.
  await p.wait(10_500);
  assert.deepEqual([seen.getState().greeted, told()], [true, false]);
  next.say({ t: 'pong' });
  assert.equal(told(), true);
});
