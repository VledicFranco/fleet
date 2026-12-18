// The page's reconnect rule (at once when a new release of the hub took over, patiently otherwise), stale builds, and a
// vault reveal that sends no password and, like any route, asks for a new cookie on a 401.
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

test('a vault reveal sends no password; a 401 anywhere asks for a new cookie, and the login route itself never does', async () => {
  const { ApiError, api, onUnauthorized } = await import('./api.ts');
  const { vault } = await import('./vault.ts');
  const realFetch = globalThis.fetch;
  const sent: Array<{ url: string; body: unknown }> = [];
  let status = 200;
  let renewals = 0;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    sent.push({ url, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(status === 200 ? { value: 'v' } : { error: 'not logged in' }), { status });
  }) as typeof fetch;
  onUnauthorized(() => { renewals++; });
  try {
    assert.equal(await vault.reveal('K'), 'v');
    assert.deepEqual(sent.at(-1), { url: '/api/vault/K/reveal', body: {} }, 'no password in the body');
    status = 401;
    await assert.rejects(vault.reveal('K'), (e) => e instanceof ApiError && e.status === 401);
    assert.equal(renewals, 1, 'the cookie expired: the page asks for a new one');
    await assert.rejects(vault.list());
    assert.equal(renewals, 2);
    await assert.rejects(api('POST', '/api/login', {}));
    assert.equal(renewals, 2, 'a refused login does not ask again (no loop)');
  } finally {
    globalThis.fetch = realFetch;
    onUnauthorized(null);
  }
});
