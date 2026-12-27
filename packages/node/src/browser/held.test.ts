// A browser while the owner holds it (W-2, ADR-040 §5), against a stand-in browser: the tab they took stays the one
// their hand moves, whatever another tab does; no key of theirs stays down after; a key the browser has no name for is
// typed as its character; a letter comes up whatever its case; when their tab closes their hand goes to the tab it came from or to none; a
// browser they held says so until its session ends; and a picture held back for a full link is sent once there is room.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEW_HOLD_IDLE_MS, decodeViewFrame } from '@fleet/protocol';
import { VIEW_BACKLOG } from './browsers.ts';
import { jpeg, settle, tab, world } from './world.testkit.ts';

const key = (k: string, down: boolean) => ({ k: 'key', down, key: k }) as const;

test('W-2 AC-3: while the owner holds a browser their keys go to the tab they took: a tab behind that loads again does not come in front, is not pictured and gets none of them', async () => {
  const w = world();
  try {
    w.session('s1');
    const hostile = tab('https://evil.example.net/'), bank = tab('https://bank.example.com/login', 'Bank');
    const br = w.open('s1', hostile, bank);
    await w.b.tick();
    w.b.heard({ t: 'view.sub', sessionId: 's1' });
    await settle();
    assert.equal(bank.casts, 1);
    w.b.hold('s1', true);
    // The tab the agent opened earlier loads itself again, and opens one more of its own.
    br.moves(hostile, 'https://evil.example.net/again');
    const more = tab('https://evil.example.net/more');
    br.opens(more, hostile);
    br.opens(tab('https://evil.example.net/alone'));
    await w.b.tick();
    await settle();
    w.b.heard({ t: 'view.input', sessionId: 's1', ev: { k: 'text', text: 'my password' } });
    await settle();
    assert.deepEqual(bank.did, ['text my password']);
    assert.deepEqual([hostile.did, more.did], [[], []], 'none of the owner\'s keys reached another tab');
    assert.equal(w.info('s1').browsing!.site, 'bank.example.com', 'the map names the tab they hold');
    assert.equal(w.states.at(-1)!.url, 'https://bank.example.com/login', 'and so does their page');
    assert.deepEqual([hostile.casts, more.casts, bank.shows !== null], [0, 0, true], 'the picture is of the tab they hold');
    assert.equal((await w.b.look('s1')).url, 'https://bank.example.com/login');
    // Handed back: today's rule again, the tab opened or moved last is in front.
    w.b.hold('s1', false);
    assert.equal(w.info('s1').browsing!.site, 'evil.example.net');
  } finally { w.cleanup(); }
});

test('W-2 AC-3: under a hold the tab in front changes only to one the owner\'s own tab opened, or, when theirs closes, back to the tab that opened it, and their page is told; a move of theirs on its way to the tab before is dropped', async () => {
  const w = world();
  try {
    w.session('s1');
    const other = tab('https://other.example.org/'), shop = tab('https://shop.example.com/', 'Shop');
    const br = w.open('s1', other, shop);
    await w.b.tick();
    w.b.heard({ t: 'view.sub', sessionId: 's1' });
    w.b.hold('s1', true);
    await settle();
    // Their click opens a link in a new tab: that one is theirs from then on.
    const pay = tab('https://pay.example.com/', 'Pay');
    w.b.heard({ t: 'view.input', sessionId: 's1', ev: { k: 'text', text: 'for the shop' } });
    br.opens(pay, shop);
    await settle();
    assert.deepEqual([shop.did, pay.did], [[], []], 'what was on its way to the tab before is dropped, not typed into the new one');
    assert.equal(w.states.at(-1)!.url, 'https://pay.example.com/');
    w.b.heard({ t: 'view.input', sessionId: 's1', ev: { k: 'text', text: 'card' } });
    await settle();
    assert.deepEqual(pay.did, ['text card']);
    // Their tab closes: the tab that opened it is theirs again, not the one that moved last, and their page hears which.
    br.moves(other, 'https://other.example.org/2');
    br.closes(pay);
    await settle();
    assert.deepEqual([w.states.at(-1)!.url, w.states.at(-1)!.tabs], ['https://shop.example.com/', 2]);
    w.b.heard({ t: 'view.input', sessionId: 's1', ev: { k: 'text', text: 'seen' } });
    await settle();
    assert.deepEqual([shop.did, other.did], [['text seen'], []]);
  } finally { w.cleanup(); }
});

test('W-2 AC-3: when the tab the owner holds closes and none opened it, no tab is theirs: the newest is shown, and gets no key, text or wheel of theirs until they press the pointer in it', async () => {
  const w = world();
  try {
    w.session('s1');
    const hostile = tab('https://evil.example.net/'), bank = tab('https://bank.example.com/', 'Bank');
    const br = w.open('s1', hostile, bank);
    await w.b.tick();
    w.b.heard({ t: 'view.sub', sessionId: 's1' });
    w.b.hold('s1', true);
    const hears = (ev: Parameters<typeof w.b.heard>[0] & { t: 'view.input' }) => w.b.heard(ev);
    hears({ t: 'view.input', sessionId: 's1', ev: key('Shift', true) });
    await settle();
    // The tab behind moves, so that it is the newest, and theirs closes as they type.
    br.moves(hostile, 'https://evil.example.net/login');
    br.closes(bank);
    await settle();
    assert.deepEqual([w.states.at(-1)!.url, w.info('s1').browsing], ['https://evil.example.net/login', { site: 'evil.example.net', held: true, touched: true }], 'they see which tab is left');
    assert.equal(hostile.casts, 1, 'and its picture');
    hears({ t: 'view.input', sessionId: 's1', ev: { k: 'text', text: 'my password' } });
    hears({ t: 'view.input', sessionId: 's1', ev: key('a', true) });
    hears({ t: 'view.input', sessionId: 's1', ev: { k: 'wheel', x: 0.5, y: 0.5, dx: 0, dy: 40 } });
    hears({ t: 'view.input', sessionId: 's1', ev: { k: 'move', x: 0.5, y: 0.5 } });
    hears({ t: 'view.input', sessionId: 's1', ev: { k: 'up', x: 0.5, y: 0.5 } });
    hears({ t: 'view.input', sessionId: 's1', ev: { k: 'go', to: 'back' } });
    await settle();
    assert.deepEqual(hostile.did, [], 'nothing of theirs reached the tab they did not choose');
    // Their press in what they see makes it theirs.
    hears({ t: 'view.input', sessionId: 's1', ev: { k: 'down', x: 0.5, y: 0.5 } });
    hears({ t: 'view.input', sessionId: 's1', ev: { k: 'text', text: 'seen' } });
    await settle();
    assert.deepEqual(hostile.did, ['down 500,250 left', 'text seen']);
    // A hold taken while no tab is open waits for their press as well.
    w.b.hold('s1', false);
    br.closes(hostile);
    w.b.hold('s1', true);
    const fresh = tab('https://fresh.example.com/');
    br.opens(fresh);
    assert.equal(w.info('s1').browsing!.site, 'fresh.example.com');
    hears({ t: 'view.input', sessionId: 's1', ev: { k: 'text', text: 'early' } });
    hears({ t: 'view.input', sessionId: 's1', ev: { k: 'down', x: 0, y: 0 } });
    hears({ t: 'view.input', sessionId: 's1', ev: { k: 'text', text: 'late' } });
    await settle();
    assert.deepEqual(fresh.did, ['down 0,0 left', 'text late']);
  } finally { w.cleanup(); }
});

test('W-2 AC-3: a letter that went down with Shift and comes up without it comes up: A down, Shift up, a up leaves no key down, and no other letter is taken for it', async () => {
  const w = world();
  try {
    w.session('s1');
    const a = tab('https://a.example.com/');
    w.open('s1', a);
    await w.b.tick();
    w.b.hold('s1', true);
    const press = (k: string, down = true) => w.b.heard({ t: 'view.input', sessionId: 's1', ev: key(k, down) });
    press('Shift'); press('A'); press('Shift', false); press('b', false); press('a', false);
    await settle();
    assert.deepEqual(a.did, ['down Shift', 'down A', 'up Shift', 'up A']);
    // The other way round, and a key with a name is only itself.
    press('z'); press('Shift'); press('Z', false); press('End'); press('end', false);
    await settle();
    assert.deepEqual(a.did.slice(4), ['down z', 'down Shift', 'up z', 'down End']);
    w.b.hold('s1', false);
    await settle();
    assert.deepEqual(a.did.slice(8), ['up Shift', 'up End'], 'what was let go of is not let go of again');
  } finally { w.cleanup(); }
});

test('W-2 AC-3: a key the owner had down when their hold ended comes up: handed back, run out, or their tab changed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world();
  try {
    w.session('s1');
    const a = tab('https://a.example.com/');
    const br = w.open('s1', a);
    await w.b.tick();
    const press = (k: string, down = true) => w.b.heard({ t: 'view.input', sessionId: 's1', ev: key(k, down) });
    // Handed back with Shift and a still down.
    w.b.hold('s1', true);
    press('Shift'); press('a'); press('b'); press('b', false);
    await settle();
    w.b.hold('s1', false);
    await settle();
    assert.deepEqual(a.did, ['down Shift', 'down a', 'down b', 'up b', 'up Shift', 'up a']);
    // A key that comes up without having gone down under this hold is nobody's.
    w.b.hold('s1', true);
    press('Shift', false);
    await settle();
    assert.equal(a.did.length, 6);
    // The hold runs out.
    press('Control');
    await settle();
    t.mock.timers.tick(VIEW_HOLD_IDLE_MS);
    await settle();
    assert.deepEqual(a.did.slice(6), ['down Control', 'up Control']);
    // Their tab opens another: the key comes up in the one it went down in.
    w.b.hold('s1', true);
    press('Alt');
    await settle();
    const b = tab('https://b.example.com/');
    br.opens(b, a);
    await settle();
    assert.deepEqual([a.did.slice(8), b.did], [['down Alt', 'up Alt'], []]);
  } finally { w.cleanup(); }
});

test('W-2 AC-3: a key of the owner\'s that the browser has no name for is typed as its character, and its coming up is nothing: ñ, á, €', async () => {
  const w = world();
  try {
    w.session('s1');
    const a = tab('https://a.example.com/');
    w.open('s1', a);
    await w.b.tick();
    w.b.hold('s1', true);
    for (const k of ['ñ', 'á', '€', 'n']) { w.b.heard({ t: 'view.input', sessionId: 's1', ev: key(k, true) }); w.b.heard({ t: 'view.input', sessionId: 's1', ev: key(k, false) }); }
    // A name it does not know, of more than one character, is no text to type.
    w.b.heard({ t: 'view.input', sessionId: 's1', ev: key('ñandú', true) });
    w.b.heard({ t: 'view.input', sessionId: 's1', ev: { k: 'text', text: 'after' } });
    await settle();
    assert.deepEqual(a.did, ['text ñ', 'text á', 'text €', 'down n', 'up n', 'text after']);
    w.b.hold('s1', false);
    await settle();
    assert.equal(a.did.length, 6, 'and none of them is let go of as a key');
  } finally { w.cleanup(); }
});

test('ADR-040 §6: a browser the owner has held says so until its session ends or starts again, through a session that joined it too, a link to it that broke and a browser that opened anew', async () => {
  const w = world();
  try {
    w.session('host');
    w.session('guest', { profile: null, join: 'host' });
    const br = w.open('host', tab('https://a.example.com/'));
    await w.b.tick();
    assert.deepEqual(w.info('host').browsing, { site: 'a.example.com', held: false });
    w.b.hold('guest', true);
    assert.deepEqual([w.info('host').browsing, w.info('guest').browsing], [{ site: 'a.example.com', held: true, touched: true }, { site: 'a.example.com', held: true, touched: true }]);
    w.b.hold('host', false);
    assert.deepEqual(w.info('host').browsing, { site: 'a.example.com', held: false, touched: true });
    assert.deepEqual(w.info('guest').browsing, { site: 'a.example.com', held: false, touched: true });
    // The node's link to the browser breaks while it runs: found again, it is the browser they held.
    br.drops();
    assert.equal(w.info('host').browsing, null);
    await w.b.tick();
    assert.deepEqual([w.info('host').browsing, w.info('guest').browsing], [{ site: 'a.example.com', held: false, touched: true }, { site: 'a.example.com', held: false, touched: true }]);
    // The browser closes and the session opens another: the node cannot know what that one kept, and says the same.
    br.ends();
    w.open('host', tab('https://b.example.com/'));
    await w.b.tick();
    assert.deepEqual(w.info('host').browsing, { site: 'b.example.com', held: false, touched: true });
    // The session ends: the browser a next run of it has is new.
    w.b.ended('host');
    await w.b.tick();
    assert.deepEqual([w.info('host').browsing, w.info('guest').browsing], [{ site: 'b.example.com', held: false }, { site: 'b.example.com', held: false }]);
    // And so does one start of it.
    w.b.hold('host', true);
    w.b.hold('host', false);
    assert.equal(w.info('host').browsing!.touched, true);
    w.b.starts(w.info('host'), {}, () => undefined);
    await w.b.tick();
    assert.equal(w.info('host').browsing!.touched, undefined);
  } finally { w.cleanup(); }
});

test('W-2: at most one picture in a tenth of a second goes to the hub: of those between, the newest, once the time is up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const w = world({ viewEveryMs: 100 });
  try {
    w.session('s1');
    const a = tab('https://a.example.com/');
    w.open('s1', a);
    await w.b.tick();
    w.b.heard({ t: 'view.sub', sessionId: 's1' });
    await settle();
    t.mock.timers.tick(1000);
    a.shows!({ jpeg: jpeg(1), width: 10, height: 10 });
    for (const n of [2, 3, 4]) { t.mock.timers.tick(10); a.shows!({ jpeg: jpeg(n), width: 10, height: 10 }); }
    assert.equal(w.frames.length, 1, 'the first goes at once, the rest wait');
    t.mock.timers.tick(69);
    assert.equal(w.frames.length, 1);
    t.mock.timers.tick(1);
    assert.equal(w.frames.length, 2);
    assert.equal(w.frames[1].length - w.frames[0].length, 3, 'the newest of them (four bytes, not one), and none of those between');
    t.mock.timers.tick(1000);
    assert.equal(w.frames.length, 2, 'each picture goes once');
  } finally { w.cleanup(); }
});

test('W-2: a picture that came while too much waited on the link is held back, not lost: it goes once there is room, the newest of them, so a page that then stands still is shown as it is', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const w = world({ viewEveryMs: 100 });
  try {
    w.session('s1');
    const a = tab('https://a.example.com/');
    w.open('s1', a);
    await w.b.tick();
    w.b.heard({ t: 'view.sub', sessionId: 's1' });
    await settle();
    t.mock.timers.tick(1000);
    w.link.waiting = VIEW_BACKLOG + 1;
    a.shows!({ jpeg: jpeg(1), width: 10, height: 10 });
    t.mock.timers.tick(10);
    a.shows!({ jpeg: jpeg(5), width: 10, height: 10 });
    assert.equal(w.frames.length, 0, 'none is sent into a full link');
    t.mock.timers.tick(300);
    assert.equal(w.frames.length, 0, 'however long it stays full');
    // The page stands still from here on: no picture comes after. The link has room again.
    w.link.waiting = 0;
    t.mock.timers.tick(100);
    assert.equal(w.frames.length, 1, 'the last picture arrives');
    assert.equal(decodeViewFrame(w.frames[0])!.jpeg.length, 5, 'the newest, not the first held back');
    assert.equal(decodeViewFrame(w.frames[0])!.seq, 1, 'a picture not sent was not counted');
    t.mock.timers.tick(1000);
    assert.equal(w.frames.length, 1, 'once');
  } finally { w.cleanup(); }
});
