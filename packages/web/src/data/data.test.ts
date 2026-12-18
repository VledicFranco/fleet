// The page's reconnect rule (at once when a new release of the hub took over, patiently otherwise), stale builds, and a
// vault reveal's 401 that is a wrong password, not a logout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconnectDelay } from './ws.ts';
import { PAGE_BUILD, staleBuild } from './build.ts';

test('the page reconnects at once (100 ms) when a new hub took over (1012), and backs off otherwise', () => {
  assert.deepEqual(reconnectDelay(1012, 4000), { delay: 100, backoff: 4000 });
  assert.deepEqual(reconnectDelay(1006, 1000), { delay: 1000, backoff: 2000 });
  assert.deepEqual(reconnectDelay(1001, 8000), { delay: 8000, backoff: 10_000 });
});

test('a page whose build is not the one the hub serves is stale; when either is unknown, it is not', () => {
  assert.equal(PAGE_BUILD, null, 'not a built page');
  assert.equal(staleBuild('a1b2c3d4e5f6', '0f0f0f0f0f0f'), true, 'the hub serves another build (a release, or a rebuild)');
  assert.equal(staleBuild('a1b2c3d4e5f6', 'a1b2c3d4e5f6'), false, 'same code: a release that did not change the UI');
  assert.equal(staleBuild('a1b2c3d4e5f6', null), false, 'a hub serving a build from before ids');
  assert.equal(staleBuild('a1b2c3d4e5f6', undefined), false, 'no word from the hub yet, or a hub from before ids');
  assert.equal(staleBuild(null, '0f0f0f0f0f0f'), false, 'a page from before ids has no pill to show anyway');
});

test("a wrong password on a vault reveal is the caller's to show; an expired cookie there still logs out", async () => {
  const { ApiError, onUnauthorized } = await import('./api.ts');
  const { vault } = await import('./vault.ts');
  const realFetch = globalThis.fetch;
  let answer = 'wrong password';
  let loggedOut = 0;
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: answer }), { status: 401 })) as typeof fetch;
  onUnauthorized(() => { loggedOut++; });
  try {
    await assert.rejects(vault.reveal('K', 'nope'), (e) => e instanceof ApiError && e.status === 401);
    assert.equal(loggedOut, 0, 'the page stays');
    answer = 'not logged in';
    await assert.rejects(vault.reveal('K', 'pw'));
    assert.equal(loggedOut, 1, 'the cookie expired: the login comes back');
    answer = 'wrong password';
    await assert.rejects(vault.list());
    assert.equal(loggedOut, 2, 'any other 401 logs out as before');
  } finally {
    globalThis.fetch = realFetch;
    onUnauthorized(null);
  }
});
