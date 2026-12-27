// When the node closes a browser nobody uses (ADR-040), against a stand-in browser and a clock the test holds: never
// under the owner's hold or eyes, never under a session that joined and works in it, never one with a profile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_CLOSE_MS, idleNow } from './idle.ts';
import { settle, tab, world } from './world.testkit.ts';

const HOUR = 60 * 60_000;

test('the rule: an isolated browser is closed an hour after its last use, and never while it is held or watched, nor one with a profile', () => {
  assert.equal(IDLE_CLOSE_MS, HOUR);
  const idle = { isolated: true, held: false, watched: false, usedAt: 1000 };
  assert.equal(idleNow(idle, 1000 + HOUR - 1), false);
  assert.equal(idleNow(idle, 1000 + HOUR), true);
  assert.equal(idleNow({ ...idle, held: true }, 1000 + 9 * HOUR), false);
  assert.equal(idleNow({ ...idle, watched: true }, 1000 + 9 * HOUR), false);
  assert.equal(idleNow({ ...idle, isolated: false }, 1000 + 9 * HOUR), false);
});

test('ADR-040: an isolated browser no session called a tool in for an hour is closed by the node; a tool call of its own session or of one that joined, a read of its page, the owner\'s hold and a watcher each keep it open', async () => {
  let now = 1_000_000;
  const w = world({ now: () => now });
  try {
    w.session('host');
    w.session('guest', { profile: null, join: 'host' });
    const br = w.open('host', tab('https://shop.example.com/'));
    await w.b.tick();
    // Used an hour less a second ago: open.
    now += HOUR - 1000;
    await w.b.tick();
    assert.equal(br.ended, 0);
    // The session that joined calls a browser tool (its hook asks the node): the hour starts anew, though the host itself called none.
    assert.equal(await w.b.free('guest'), null);
    now += HOUR - 1000;
    await w.b.tick();
    assert.equal(br.ended, 0, 'a helper at work keeps the browser it works in');
    // The host's own call does the same.
    assert.equal(await w.b.free('host'), null);
    now += HOUR - 1000;
    await w.b.tick();
    assert.equal(br.ended, 0);
    // Read as text, for the owner or for Lysica (`browser.look`): in use, as by a tool.
    assert.equal((await w.b.look('host')).open, true);
    now += HOUR - 1000;
    await w.b.tick();
    assert.equal(br.ended, 0, 'a browser someone reads is not closed under them');
    // The owner takes it over and stays for hours (their hand keeps the hold): never closed under it, and not in the hour after they let go.
    w.b.hold('host', true);
    now += 3 * HOUR;
    await w.b.tick();
    assert.equal(br.ended, 0, 'never under the owner\'s hold');
    w.b.hold('host', false);
    now += HOUR - 1000;
    await w.b.tick();
    assert.equal(br.ended, 0, 'the hour counts from when they let go');
    // Watched, by the session that joined: open however long.
    w.b.heard({ t: 'view.sub', sessionId: 'guest' });
    now += 5 * HOUR;
    await w.b.tick();
    assert.equal(br.ended, 0, 'never under a watcher\'s eyes');
    w.b.heard({ t: 'view.unsub', sessionId: 'guest' });
    await w.b.tick();
    // Nobody for an hour: closed, once.
    now += HOUR;
    await w.b.tick();
    await settle();
    assert.equal(br.ended, 1, 'closed after an hour of nobody');
    await w.b.tick();
    assert.equal(br.ended, 1, 'and asked to close once, not at every look');
  } finally { w.cleanup(); }
});

test('ADR-040: a browser with a profile is never closed for want of use: its window is the owner\'s', async () => {
  let now = 1_000_000;
  const w = world({ now: () => now });
  try {
    w.session('s1', { profile: 'work' });
    const br = w.open('s1', tab('https://mail.example.com/'));
    await w.b.tick();
    now += 24 * HOUR;
    await w.b.tick();
    await settle();
    assert.equal(br.ended, 0);
  } finally { w.cleanup(); }
});
