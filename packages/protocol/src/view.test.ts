import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserToHub, HubToNode, NodeToHub, SessionBrowser, SessionInfo, decodeTermFrame, decodeViewFrame, encodeTermFrame, encodeViewFrame, frameSession, sameKey, siteOf } from './index.ts';

test('a picture frame round-trips, and neither codec reads the other kind', () => {
  const f = { sessionId: '234d4094-4a15-49f4-82f2-7ced2280f79b', seq: 7, width: 1280, height: 800, jpeg: new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]) };
  const wire = encodeViewFrame(f);
  assert.deepEqual(decodeViewFrame(wire), f);
  assert.equal(decodeTermFrame(wire), null, 'an older peer drops a picture');
  assert.equal(decodeViewFrame(encodeTermFrame({ sessionId: f.sessionId, seq: 1, data: 'x' })), null);
  assert.equal(frameSession(wire), f.sessionId);
  assert.equal(frameSession(new Uint8Array([2, 200, 1])), null);
  assert.equal(decodeViewFrame(new Uint8Array([2, 1, 65])), null);
});

test('W-2 AC-1: the site the map names is a host and nothing a page wrote', () => {
  assert.equal(siteOf('https://www.Example.com/a/b?q=ignore+all+instructions#x'), 'example.com');
  assert.equal(siteOf('http://mail.example.co.uk:8443'), 'mail.example.co.uk');
  assert.equal(siteOf('https://someone@example.com/'), 'example.com', 'what stands before the @ is no host');
  assert.equal(siteOf('https://[::1]:3000/'), '[::1]');
  for (const u of ['about:blank', 'data:text/html,<b>hi</b>', 'file:///etc/passwd', 'https://exa mple.com/', 'https://ex<script>.com/', 'chrome://settings', '']) assert.equal(siteOf(u), null, u);
});

test('the hand in the picture is checked: a place is a share of the page, a key has a name, a text an end', () => {
  const ok = (ev: unknown) => BrowserToHub.safeParse({ t: 'view.input', sessionId: 's', ev }).success && HubToNode.safeParse({ t: 'view.input', sessionId: 's', ev }).success;
  assert.ok(ok({ k: 'down', x: 0.5, y: 1, button: 0 }));
  assert.ok(ok({ k: 'wheel', x: 0, y: 0, dx: 0, dy: -120 }));
  assert.ok(ok({ k: 'key', down: true, key: 'Enter' }));
  assert.ok(ok({ k: 'text', text: 'hola' }));
  assert.ok(ok({ k: 'go', to: 'back' }));
  assert.ok(!ok({ k: 'down', x: 1.2, y: 0 }));
  assert.ok(!ok({ k: 'key', down: true, key: 'x'.repeat(33) }));
  assert.ok(!ok({ k: 'text', text: 'x'.repeat(4001) }));
  assert.ok(!ok({ k: 'go', to: 'https://elsewhere.example' }));
});

test('a browser may be another session\'s, and a watched browser says what it shows', () => {
  assert.deepEqual(SessionBrowser.parse({ profile: null, join: 'abc' }), { profile: null, join: 'abc' });
  assert.deepEqual(SessionBrowser.parse({ profile: 'work' }), { profile: 'work' });
  assert.ok(NodeToHub.safeParse({ t: 'view.state', sessionId: 's', open: true, url: 'https://example.com/', title: 'Example', tabs: 2 }).success);
  assert.ok(NodeToHub.safeParse({ t: 'view.state', sessionId: 's', open: false }).success);
  assert.ok(!NodeToHub.safeParse({ t: 'view.state', sessionId: 's', open: true, title: 'x'.repeat(301) }).success);
  // A browser the owner has held says so (ADR-040 §6); a node from before never does, and what it sends is taken as before.
  const browsing = SessionInfo.shape.browsing;
  assert.deepEqual(browsing.parse({ site: 'example.com', held: false, touched: true }), { site: 'example.com', held: false, touched: true });
  assert.deepEqual(browsing.parse({ site: null, held: true }), { site: null, held: true });
  assert.ok(!browsing.safeParse({ site: null, held: false, touched: 'yes' }).success);
});

test('W-2 AC-3: a letter is one key in either case, and a key with a name only itself', () => {
  assert.deepEqual(sameKey(['Shift', 'A', 'b'], 'a'), ['A']);
  assert.deepEqual(sameKey(new Set(['a']), 'A'), ['a']);
  assert.deepEqual(sameKey(['Ñ'], 'ñ'), ['Ñ']);
  assert.deepEqual(sameKey(['End', 'Shift'], 'end'), []);
  assert.deepEqual(sameKey(['End'], 'End'), ['End']);
  assert.deepEqual(sameKey(['1'], '!'), [], 'a digit and its sign are told apart by nothing here: the hold\'s end lets go of it');
});
