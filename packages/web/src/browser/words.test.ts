// A session's browser in words (W-2): the address without its raw length, the one state the view is in, the map's line
// and the chip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { VIEW_HOLD_IDLE_MS } from '@fleet/protocol/browser';
import { addressOf, browsingLine, browsingOf, chipOf, holdLeft, middle, NOT_CONNECTED, phaseOf, phaseWords, startsWhen, viewTarget, type Phase } from './words.ts';

const session = (id: string, more: object = {}) => ({ id, name: id, nodeId: 'n1', role: 'worker', state: 'busy', browser: { profile: null }, ...more }) as unknown as SessionInfo;

test('an address is its site, strong, and the rest of it cut in the middle: never the raw line', () => {
  assert.deepEqual(addressOf('https://www.example.com/'), { host: 'example.com', rest: '' });
  assert.deepEqual(addressOf('https://example.com/orders/42?tab=items#top'), { host: 'example.com', rest: '/orders/42?tab=items#top' });
  const long = addressOf(`https://shop.example.com/search?q=${'a'.repeat(2000)}&page=2`)!;
  assert.equal(long.host, 'shop.example.com');
  assert.equal(long.rest.length, 44);
  assert.match(long.rest, /^\/search\?q=a+…a+&page=2$/, 'its beginning and its end say most');
  assert.equal(addressOf(undefined), null);
  assert.equal(addressOf('about:blank'), null);
  assert.deepEqual(addressOf(`data:text/html,${'x'.repeat(500)}`), { host: '', rest: 'data page' }, 'a page that is no site is named by its kind, not written out');
  const host = addressOf(`https://${'a'.repeat(60)}.example.com/`)!.host;
  assert.equal(host.length, 40);
  assert.match(host, /^…a+\.example\.com$/, 'a long host is cut at the left: its end says whose it is');
  assert.equal(middle('abcdefghij', 5), 'ab…ij');
  assert.equal(middle('abc', 5), 'abc');
});

const STARTS = 'Its browser starts when it next needs the web.';

test('the view is in one state, and each says what is happening in words', () => {
  const base = { ended: false, online: true, error: null, open: null, browsing: false, picture: false, held: false };
  const of = (more: object): Phase => phaseOf({ ...base, ...more });
  assert.equal(of({}), 'closed', 'no browser is open, by the fleet\'s word: nothing is waited for');
  assert.equal(of({ browsing: true }), 'connecting');
  assert.equal(of({ open: true }), 'connecting');
  assert.equal(of({ open: false, browsing: true, picture: true }), 'closed', 'the hub\'s own word counts');
  assert.equal(of({ open: true, picture: true }), 'live');
  assert.equal(of({ open: true, picture: true, held: true }), 'held');
  assert.equal(of({ open: true, held: true }), 'connecting', 'nothing is driven that cannot be seen');
  assert.equal(of({ error: 'no', picture: true }), 'error');
  assert.equal(of({ online: false, picture: true, error: 'no' }), 'away');
  assert.equal(of({ ended: true, online: false }), 'ended');

  assert.deepEqual(phaseWords('closed', 'shop', 'laptop', null, STARTS), { says: 'shop has no page open now.', more: STARTS, again: false }, 'also after it closed by itself: no fault, and nothing to do');
  // The hub's own words. A computer that is not connected keeps the view a watcher: that is the away state, not a fault.
  assert.equal(of({ error: NOT_CONNECTED, picture: true }), 'away');
  assert.equal(NOT_CONNECTED, 'Its computer is not connected. The picture comes back when it is.');
  for (const final of ['This session is no longer there.', 'This session has no browser.', 'The Fleet on its computer is too old to show a browser. Update it there.']) {
    assert.equal(of({ error: final }), 'error', final);
    assert.deepEqual(phaseWords('error', 'shop', 'laptop', final, STARTS), { says: 'shop\'s browser cannot be watched.', more: final, again: false }, 'asking again changes nothing there');
  }
  assert.deepEqual(phaseWords('error', 'shop', 'laptop', 'Its computer runs an older Fleet', STARTS), { says: 'shop\'s browser cannot be watched.', more: 'Its computer runs an older Fleet', again: true });
  assert.match(phaseWords('away', 'shop', 'laptop', null, STARTS)!.says, /^laptop is offline/);
  assert.match(phaseWords('connecting', 'shop', 'laptop', null, STARTS)!.says, /Opening shop's browser/);
  assert.equal(phaseWords('live', 'shop', 'laptop', null, STARTS), null);
  assert.equal(phaseWords('held', 'shop', 'laptop', null, STARTS), null);
  // One thing to do at most.
  for (const p of ['ended', 'away', 'closed', 'connecting'] as Phase[]) assert.equal(phaseWords(p, 'shop', 'laptop', null, STARTS)!.again, false, p);
});

test('a browser that is not open: one of its own starts when its session needs the web, one that was joined with the session it belongs to, and once that ended it does not', () => {
  const shop = session('shop'), helper = session('helper', { browser: { profile: null, join: 'shop' } });
  assert.equal(startsWhen(shop, [shop, helper]), STARTS);
  assert.equal(startsWhen(helper, [shop, helper]), "It works in shop's browser, which starts when shop next needs the web.");
  assert.equal(startsWhen(helper, [session('shop', { state: 'exited' }), helper]), "It worked in shop's browser, which closed with that session.");
  assert.equal(startsWhen(helper, [helper]), "It worked in another session's browser, which closed with that session.", 'taken off the list since');
});

test('W-2 AC-1: the map\'s line says where a session browses, that the owner holds its browser, or whose browser it works in', () => {
  const host = session('shop', { browsing: { site: 'example.com', held: false } });
  const guest = session('helper', { browser: { profile: null, join: 'shop' } });
  const all = [host, guest, session('idle')];
  assert.equal(browsingLine(host, all), 'browsing example.com');
  assert.equal(browsingLine(session('blank', { browsing: { site: null, held: false } }), all), 'has its browser open');
  assert.equal(browsingLine(session('idle'), all), null, 'no browser open: no line and no mark');
  assert.equal(browsingLine(guest, all), 'in shop\'s browser');
  const held = session('shop', { browsing: { site: 'example.com', held: true } });
  assert.equal(browsingLine(held, [held, guest]), 'you hold its browser');
  assert.equal(browsingLine(guest, [held, guest]), 'you hold its browser', 'a guest waits with its host');
  assert.equal(browsingLine(guest, [session('shop'), guest]), null, 'its host\'s browser is not open');
  assert.equal(browsingLine(session('helper', { browser: { profile: null, join: 'gone' }, browsing: { site: 'example.org', held: false } }), []), 'in another session\'s browser');
});

test('W-2 AC-1: the chip on a session\'s page reads the site while its browser is open, and what browser it is while not', () => {
  const all = [session('shop', { browsing: { site: 'example.com', held: false } })];
  assert.deepEqual(chipOf(all[0], all, 'laptop'), { text: 'example.com', about: 'Its browser is open. A browser of its own that keeps nothing when the session ends', live: true, held: false });
  assert.equal(chipOf(session('a'), all, 'laptop'), null, 'a browser of its own that is not open asks no room');
  assert.equal(chipOf(session('a', { browser: { profile: 'gmail' } }), all, 'laptop')!.text, 'browser: gmail');
  assert.match(chipOf(session('a', { browser: { profile: 'gmail' } }), all, 'laptop')!.about, /keeps its logins on laptop/);
  const guest = chipOf(session('helper', { browser: { profile: null, join: 'shop' } }), all, 'laptop')!;
  assert.deepEqual([guest.text, guest.live], ['example.com', true], 'a guest sees what its host has open');
  assert.match(guest.about, /works in shop's browser/);
  assert.equal(chipOf(session('helper', { browser: { profile: null, join: 'idle' } }), [session('idle')], 'laptop')!.text, 'in idle\'s browser');
  assert.equal(chipOf(session('old', { browser: undefined }), all, 'laptop'), null, 'a session of an older computer has none to show');
  assert.equal(chipOf(session('b', { browsing: { site: null, held: true } }), all, 'laptop')!.text, 'browser open');
});

test('a guest is watched and held through the session whose browser it works in', () => {
  assert.equal(viewTarget(session('shop')), 'shop');
  assert.equal(viewTarget(session('helper', { browser: { profile: null, join: 'shop' } })), 'shop');
  const host = session('shop', { browsing: { site: 'example.com', held: true } });
  assert.deepEqual(browsingOf(session('helper', { browser: { profile: null, join: 'shop' } }), [host]), { site: 'example.com', held: true });
});

test('W-2 AC-3: the end of a hold is counted down only in its last half minute', () => {
  const t0 = 1_000_000;
  assert.equal(holdLeft(t0, t0), null);
  assert.equal(holdLeft(t0, t0 + VIEW_HOLD_IDLE_MS - 30_001), null);
  assert.equal(holdLeft(t0, t0 + VIEW_HOLD_IDLE_MS - 30_000), 30);
  assert.equal(holdLeft(t0, t0 + VIEW_HOLD_IDLE_MS - 1500), 2);
  assert.equal(holdLeft(t0, t0 + VIEW_HOLD_IDLE_MS + 5000), 0);
  assert.equal(holdLeft(null, t0), null, 'taken on another device: when it ends is not known here');
});
