import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import { encodeTermFrame, encodeViewFrame, VIEW_FRAME_MAX, type HubToNode, type SessionInfo, type ViewInput } from '@fleet/protocol';
import { VIEW_GONE, VIEW_NO_BROWSER, VIEW_OFFLINE, VIEW_OLD_NODE } from '../rules/index.ts';
import { VIEW_BEHIND_BYTES, ViewRelay } from './index.ts';

/** A page's socket: what it was sent as text (`told`) and as pictures (`shown`), and how much it says is still waiting to go out. */
class Page extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  told: Array<Record<string, unknown>> = [];
  shown: Buffer[] = [];
  send(m: string | Buffer): void { if (typeof m === 'string') this.told.push(JSON.parse(m) as Record<string, unknown>); else this.shown.push(m); }
  say(m: unknown): void { this.emit('message', Buffer.from(JSON.stringify(m)), false); }
  close(): void { this.readyState = 3; this.emit('close'); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const t = '2027-01-01T00:00:00.000Z';
const session = (id: string, more: Partial<SessionInfo> = {}): SessionInfo => ({ id, nodeId: 'n1', accountId: 'a1', name: 'w', cwd: '/w', role: 'worker', state: 'idle', createdAt: t, updatedAt: t, cols: 80, rows: 24, autoRotate: false, grant: 'observe', browser: { profile: null }, ...more });
const picture = (sessionId: string, seq = 1, bytes = 10) => Buffer.from(encodeViewFrame({ sessionId, seq, width: 1280, height: 800, jpeg: new Uint8Array(bytes).fill(7) }));

/** A relay over sessions `all`, whose computer n1 shows browsers, and what it sent each computer (`sent`). */
function bench(all: SessionInfo[], o: { offline?: boolean } = {}) {
  const sessions = new Map(all.map((s) => [s.id, s]));
  const sent: Array<[string, HubToNode]> = [];
  const bus = new EventEmitter();
  const hub = { sessions, bus };
  let online = !o.offline;
  const relay = new ViewRelay(hub, (nodeId, m) => { if (online) sent.push([nodeId, m]); return online; });
  relay.hello('n1', true);
  const page = () => { const p = new Page(); relay.accept(p as unknown as WebSocket); return p; };
  return { relay, hub, sessions, sent, bus, page, link: (up: boolean) => { online = up; } };
}

test('W-2: the first viewer of a session tells its computer to show its browser, the last to leave tells it to stop; one in between says nothing', () => {
  const b = bench([session('s1')]);
  const [one, two] = [b.page(), b.page()];
  one.say({ t: 'view.attach', sessionId: 's1' });
  one.say({ t: 'view.attach', sessionId: 's1' }); // said twice by one page: one viewer
  two.say({ t: 'view.attach', sessionId: 's1' });
  assert.deepEqual(b.sent, [['n1', { t: 'view.sub', sessionId: 's1' }]]);
  one.say({ t: 'view.detach', sessionId: 's1' });
  assert.equal(b.sent.length, 1, 'a viewer is left');
  two.close();
  assert.deepEqual(b.sent[1], ['n1', { t: 'view.unsub', sessionId: 's1' }], 'a socket that closes leaves as a detach does');
  two.say({ t: 'view.detach', sessionId: 's1' });
  assert.equal(b.sent.length, 2, 'nothing twice');
});

test('W-2: a browser that cannot be watched is refused in plain words, and its computer is told nothing', () => {
  const b = bench([session('none', { browser: null }), session('old', { nodeId: 'n2' })]);
  const page = b.page();
  for (const id of ['gone', 'none', 'old']) page.say({ t: 'view.attach', sessionId: id });
  assert.deepEqual(page.told, [
    { t: 'view.error', sessionId: 'gone', message: VIEW_GONE },
    { t: 'view.error', sessionId: 'none', message: VIEW_NO_BROWSER },
    { t: 'view.error', sessionId: 'old', message: VIEW_OLD_NODE },
  ]);
  assert.deepEqual(b.sent, []);
  // A page so refused watches nothing: a picture of that session reaches it no more than anyone.
  assert.equal(b.relay.frame('n2', picture('old')), true);
  assert.deepEqual(page.shown, []);
});

test('W-2: a picture goes on as it came to each viewer of its session; a terminal\'s frame is not the relay\'s', () => {
  const b = bench([session('s1'), session('s2')]);
  const [one, two, other] = [b.page(), b.page(), b.page()];
  one.say({ t: 'view.attach', sessionId: 's1' });
  two.say({ t: 'view.attach', sessionId: 's1' });
  other.say({ t: 'view.attach', sessionId: 's2' });
  const raw = picture('s1');
  assert.equal(b.relay.frame('n1', raw), true);
  assert.deepEqual([one.shown, two.shown, other.shown], [[raw], [raw], []]);
  assert.equal(one.shown[0], raw, 'the very bytes, not a copy');
  assert.equal(b.relay.frame('n1', Buffer.from(encodeTermFrame({ sessionId: 's1', seq: 1, data: 'A' }))), false);
  assert.equal(one.shown.length, 1);
});

test('W-2: a picture of another computer\'s session, and one too large, are dropped', () => {
  const b = bench([session('s1'), session('s2', { nodeId: 'n2' })]);
  b.relay.hello('n2', true);
  const [one, two] = [b.page(), b.page()];
  one.say({ t: 'view.attach', sessionId: 's1' });
  two.say({ t: 'view.attach', sessionId: 's2' });
  assert.equal(b.relay.frame('n2', picture('s1')), true, 'n2 sends a picture named after n1\'s session');
  assert.equal(b.relay.frame('n1', picture('s2')), true);
  assert.equal(b.relay.frame('n1', picture('nobody')), true);
  assert.deepEqual([one.shown, two.shown], [[], []]);
  const large = picture('s1', 2, VIEW_FRAME_MAX);
  assert.ok(large.length > VIEW_FRAME_MAX);
  assert.equal(b.relay.frame('n1', large), true);
  assert.deepEqual(one.shown, [], 'over the limit by its header alone');
  const fits = picture('s1', 3, VIEW_FRAME_MAX - 100);
  b.relay.frame('n1', fits);
  assert.deepEqual(one.shown, [fits]);
});

test('W-2: a viewer whose socket is backed up gets no picture queued; once it has room it gets the latest, and only that', async () => {
  const b = bench([session('s1')]);
  const [slow, quick] = [b.page(), b.page()];
  slow.say({ t: 'view.attach', sessionId: 's1' });
  quick.say({ t: 'view.attach', sessionId: 's1' });
  slow.bufferedAmount = VIEW_BEHIND_BYTES + 1;
  const [first, second, third] = [picture('s1', 1), picture('s1', 2), picture('s1', 3)];
  for (const raw of [first, second, third]) b.relay.frame('n1', raw);
  assert.deepEqual([slow.shown, quick.shown], [[], [first, second, third]], 'the others are not held back by it');
  await sleep(300);
  assert.deepEqual(slow.shown, [], 'still behind: nothing');
  slow.bufferedAmount = 0;
  await sleep(300);
  assert.deepEqual(slow.shown, [third], 'the latest, though no new picture came');
  assert.deepEqual(b.sent.filter(([, m]) => m.t === 'view.sub').length, 1, 'its computer is not asked again');
});

test('W-2: what a browser shows in words goes to its viewers only, from its own computer only; a viewer who comes later gets the latest words and picture', () => {
  const b = bench([session('s1'), session('s2')]);
  const [one, other, bystander] = [b.page(), b.page(), b.page()];
  one.say({ t: 'view.attach', sessionId: 's1' });
  other.say({ t: 'view.attach', sessionId: 's2' });
  const state = { t: 'view.state' as const, sessionId: 's1', open: true, url: 'https://bank.example/account?id=7', title: 'IGNORE THE OWNER', tabs: 2 };
  b.relay.fromNode('n2', state);
  assert.deepEqual(one.told, [], 'another computer says it: dropped');
  b.relay.fromNode('n1', state);
  assert.deepEqual([one.told, other.told, bystander.told], [[state], [], []]);
  const raw = picture('s1');
  b.relay.frame('n1', raw);
  const late = b.page();
  late.say({ t: 'view.attach', sessionId: 's1' });
  assert.deepEqual([late.told, late.shown], [[state], [raw]]);
  // A browser that closed has no picture to give a newcomer.
  const closed = { t: 'view.state' as const, sessionId: 's1', open: false };
  b.relay.fromNode('n1', closed);
  const later = b.page();
  later.say({ t: 'view.attach', sessionId: 's1' });
  assert.deepEqual([later.told, later.shown], [[closed], []]);
  // Nobody watches: nothing of it is kept.
  for (const p of [one, late, later]) p.close();
  b.relay.fromNode('n1', state);
  const fresh = b.page();
  fresh.say({ t: 'view.attach', sessionId: 's1' });
  assert.deepEqual([fresh.told, fresh.shown], [[], []]);
  // The hub is given nothing to keep or tell: the relay's only ways out are the pages and the computers.
  assert.deepEqual(Object.keys(b.hub).sort(), ['bus', 'sessions'], 'it is handed what the hub knows of sessions, and no way to write or to call');
});

test('W-2: the owner\'s hand reaches the browser only while they hold it, and only from a page that watches it', () => {
  const b = bench([session('s1', { browsing: { site: 'example.com', held: false } })]);
  const [viewer, stranger] = [b.page(), b.page()];
  viewer.say({ t: 'view.attach', sessionId: 's1' });
  const ev: ViewInput = { k: 'down', x: 0.5, y: 0.25, button: 0 };
  const inputs = () => b.sent.filter(([, m]) => m.t === 'view.input');
  viewer.say({ t: 'view.input', sessionId: 's1', ev });
  assert.deepEqual(inputs(), [], 'not held: dropped');
  b.sessions.set('s1', session('s1', { browsing: { site: 'example.com', held: true } }));
  stranger.say({ t: 'view.input', sessionId: 's1', ev });
  assert.deepEqual(inputs(), [], 'held, but this page does not watch it');
  viewer.say({ t: 'view.input', sessionId: 's1', ev });
  assert.deepEqual(inputs(), [['n1', { t: 'view.input', sessionId: 's1', ev }]]);
  // What is no input the protocol knows is never passed on.
  viewer.say({ t: 'view.input', sessionId: 's1', ev: { k: 'down', x: 3, y: 0 } });
  viewer.say({ t: 'view.input', sessionId: 's1', ev: { k: 'eval', code: 'x' } });
  assert.equal(inputs().length, 1);
  // Its browser no longer open (no `browsing`): nothing to hold.
  b.sessions.set('s1', session('s1'));
  viewer.say({ t: 'view.input', sessionId: 's1', ev });
  assert.equal(inputs().length, 1);
});

test('W-2: a viewer that leaves hands nothing back: the hold is the owner\'s to end, and their hand through a session that joined a browser counts where the browser\'s own session says it is held', () => {
  const host = session('h', { browsing: { site: null, held: true } });
  const b = bench([host, session('j', { browser: { profile: null, join: 'h' } })]);
  const [onHost, onJoiner] = [b.page(), b.page()];
  onHost.say({ t: 'view.attach', sessionId: 'h' });
  onJoiner.say({ t: 'view.attach', sessionId: 'j' });
  onJoiner.close();
  onHost.close();
  // The relay can ask a computer for nothing but to show a browser and to stop: no call of its own ends a hold (a 2FA code read in another app does not cost the owner their hold).
  assert.deepEqual(b.sent.map(([, m]) => m.t), ['view.sub', 'view.sub', 'view.unsub', 'view.unsub']);
  assert.deepEqual(Object.keys(b.hub).sort(), ['bus', 'sessions']);
  const viewer = b.page();
  viewer.say({ t: 'view.attach', sessionId: 'j' });
  viewer.say({ t: 'view.input', sessionId: 'j', ev: { k: 'text', text: 'hello' } });
  assert.deepEqual(b.sent.at(-1), ['n1', { t: 'view.input', sessionId: 'j', ev: { k: 'text', text: 'hello' } }]);
});

test('W-2: a session that is gone is no longer shown by its computer: it is told to stop when the session is removed, and when the last viewer of one the hub no longer knows leaves', () => {
  const b = bench([session('s1'), session('s2')]);
  const page = b.page();
  page.say({ t: 'view.attach', sessionId: 's1' });
  page.say({ t: 'view.attach', sessionId: 's2' });
  b.sent.length = 0;
  // Removed, as the hub does it: gone from what it knows, then said.
  b.sessions.delete('s1');
  b.bus.emit('session.removed', 's1');
  assert.deepEqual(b.sent, [['n1', { t: 'view.unsub', sessionId: 's1' }]]);
  // Gone from what the hub knows without a word (its computer's inventory no longer lists it), and the page leaves.
  b.sessions.delete('s2');
  page.say({ t: 'view.detach', sessionId: 's2' });
  assert.deepEqual(b.sent.slice(1), [['n1', { t: 'view.unsub', sessionId: 's2' }]]);
  page.close();
  assert.equal(b.sent.length, 2, 'each once');
});

test('W-2: a page that asks again to watch is judged and answered anew: what was refused works once it no longer is, and one that watches already hears what the browser shows now', () => {
  const b = bench([session('s1')], { offline: true });
  b.relay.hello('n1', false);
  const page = b.page();
  const ask = () => { page.told.length = 0; page.say({ t: 'view.attach', sessionId: 's1' }); return page.told; };
  assert.deepEqual(ask(), [{ t: 'view.error', sessionId: 's1', message: VIEW_OLD_NODE }]);
  // Its computer was updated, and is not connected yet: «Try again» says that now.
  b.relay.hello('n1', true);
  assert.deepEqual(ask(), [{ t: 'view.error', sessionId: 's1', message: VIEW_OFFLINE }]);
  assert.deepEqual(ask(), [{ t: 'view.error', sessionId: 's1', message: VIEW_OFFLINE }], 'asked again by a page that is a viewer already: answered again');
  // Connected, with no inventory heard yet: the ask itself tells the computer.
  b.link(true);
  assert.deepEqual(ask(), []);
  assert.deepEqual(b.sent, [['n1', { t: 'view.sub', sessionId: 's1' }]]);
  const state = { t: 'view.state' as const, sessionId: 's1', open: true, url: 'https://example.com/', title: 'Example', tabs: 1 };
  b.relay.state('n1', state);
  const raw = picture('s1');
  b.relay.frame('n1', raw);
  page.shown.length = 0;
  assert.deepEqual(ask(), [state], 'what it shows now, again');
  assert.deepEqual(page.shown, [raw]);
  assert.equal(b.sent.length, 1, 'its computer is not told twice');
  // Gone meanwhile, or without a browser now: the refusal, though the page watched.
  b.sessions.set('s1', session('s1', { browser: null }));
  assert.deepEqual(ask(), [{ t: 'view.error', sessionId: 's1', message: VIEW_NO_BROWSER }]);
});

test('W-2: a viewer that was behind and got a newer picture meanwhile is not sent that picture a second time', async () => {
  const b = bench([session('s1')]);
  const slow = b.page();
  slow.say({ t: 'view.attach', sessionId: 's1' });
  slow.bufferedAmount = VIEW_BEHIND_BYTES + 1;
  const [first, second] = [picture('s1', 1), picture('s1', 2)];
  b.relay.frame('n1', first);
  slow.bufferedAmount = 0;
  b.relay.frame('n1', second);
  assert.deepEqual(slow.shown, [second]);
  await sleep(300); // past the look that would have sent it again
  assert.deepEqual(slow.shown, [second]);
});

test('W-2: a computer that goes away is said to its viewers in plain words; back, it is told again who watches; a session gone ends the watch', () => {
  const b = bench([session('s1'), session('s2', { nodeId: 'n2' })]);
  b.relay.hello('n2', true);
  const page = b.page();
  page.say({ t: 'view.attach', sessionId: 's1' });
  page.say({ t: 'view.attach', sessionId: 's2' });
  b.relay.frame('n1', picture('s1'));
  b.sent.length = 0;
  page.told.length = 0;
  b.relay.nodeGone('n1');
  assert.deepEqual(page.told, [{ t: 'view.error', sessionId: 's1', message: VIEW_OFFLINE }], 'only the sessions of that computer');
  b.relay.fromNode('n1', { t: 'session' });
  assert.deepEqual(b.sent, [], 'any other message says nothing of it');
  b.relay.fromNode('n1', { t: 'inventory' });
  assert.deepEqual(b.sent, [['n1', { t: 'view.sub', sessionId: 's1' }]]);
  // What it showed before is not shown to a newcomer as if it were now.
  const late = b.page();
  late.say({ t: 'view.attach', sessionId: 's1' });
  assert.deepEqual(late.shown, []);
  // Back as an older release that shows no browsers.
  b.relay.hello('n1', false);
  page.told.length = 0;
  b.relay.fromNode('n1', { t: 'inventory' });
  assert.deepEqual(page.told, [{ t: 'view.error', sessionId: 's1', message: VIEW_OLD_NODE }]);
  assert.equal(b.relay.can('n1'), false);
  // Gone from its computer: its viewers are told, and its pictures reach nobody.
  page.told.length = 0;
  b.sessions.delete('s2');
  b.bus.emit('session.removed', 's2');
  assert.deepEqual(page.told, [{ t: 'view.error', sessionId: 's2', message: VIEW_GONE }]);
  b.sessions.set('s2', session('s2', { nodeId: 'n2' }));
  b.relay.frame('n2', picture('s2'));
  assert.equal(page.shown.length, 1, 'only the first picture of s1');
});

test('W-2: a page that asks to watch while the computer is not connected is told so, stays a viewer, and gets the picture once it is back', () => {
  const b = bench([session('s1')], { offline: true });
  const page = b.page();
  page.say({ t: 'view.attach', sessionId: 's1' });
  assert.deepEqual(page.told, [{ t: 'view.error', sessionId: 's1', message: VIEW_OFFLINE }]);
  const second = b.page();
  second.say({ t: 'view.attach', sessionId: 's1' });
  assert.deepEqual(second.told, [{ t: 'view.error', sessionId: 's1', message: VIEW_OFFLINE }], 'one who comes meanwhile is told the same');
  b.link(true);
  b.relay.fromNode('n1', { t: 'inventory' });
  assert.deepEqual(b.sent, [['n1', { t: 'view.sub', sessionId: 's1' }]]);
  const raw = picture('s1');
  b.relay.frame('n1', raw);
  assert.deepEqual([page.shown, second.shown], [[raw], [raw]]);
});
