// The page's reconnect rule (at once when a new release of the hub took over, patiently otherwise), stale builds, and a
// vault reveal that sends no password and, like any route, asks for a new cookie on a 401.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSaved, save, saved, seenElsewhere } from './saved.ts';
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

test('who asks for something is not told that it was not done when nobody said so', async () => {
  const { ApiError, api, unanswered } = await import('./api.ts');
  const realFetch = globalThis.fetch;
  let answer = (): Response => { throw new TypeError('Failed to fetch'); };
  Object.assign(globalThis, { fetch: async () => answer() });
  const asked = () => api('POST', '/api/sessions', {}).then(() => null, (e: unknown) => e);
  try {
    assert.equal(unanswered(await asked()), true, 'the network');
    for (const [status, body, is] of [
      [502, 'Bad Gateway', true], [503, '', true], [504, '<html>', true],
      [504, { error: 'node rpc session.spawn timed out' }, true], [503, { error: 'node disconnected' }, true],
      [503, { error: 'node mini is offline' }, false], [503, { error: 'the vault is not open' }, false],
      [409, { error: 'node session cap reached' }, false], [400, { error: 'no such folder' }, false], [401, {}, false], [500, {}, false],
    ] as const) {
      answer = () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
      const e = await asked();
      assert.ok(e instanceof ApiError);
      assert.equal(unanswered(e), is, `${status} ${JSON.stringify(body)}`);
    }
  } finally { Object.assign(globalThis, { fetch: realFetch }); }
});

/** Waits for what must come; the 60 s only end a hang (the assertion behind it then says what it found). */
const until = async (ok: () => boolean) => { for (const end = Date.now() + 60_000; !ok() && Date.now() < end;) await new Promise((r) => setTimeout(r, 10)); };

test('saved state: the hub\'s value wins, except one this browser could not send yet; one the hub never had is sent', async () => {
  const store = new Map<string, string>([['fleet.ns.model', '"mine"'], ['fleet.ns.mode', '"old"'], ['fleet.ns.node', '"n1"'], ['fleet.unsent', '["ns.model"]']]);
  const g = globalThis as Record<string, unknown>;
  const before = { localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), fetch: g.fetch };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } } });
  const sent: string[] = [];
  g.fetch = async (p: string, o: { method: string; body?: string }) => {
    if (o.method === 'PUT') sent.push(`${p} ${o.body}`);
    return new Response(JSON.stringify(o.method === 'GET' ? { values: { 'ns.model': 'theirs', 'ns.mode': 'plan' } } : { ok: true }));
  };
  try {
    await loadSaved();
    assert.equal(saved('ns.model', ''), 'mine');
    assert.equal(saved('ns.mode', ''), 'plan');
    assert.equal(saved('ns.autoRotate', true), true);
    await until(() => store.get('fleet.unsent') === '[]');
    assert.deepEqual(sent.sort(), ['/api/state/ns.model {"value":"mine"}', '/api/state/ns.node {"value":"n1"}']);
    assert.equal(store.get('fleet.unsent'), '[]');
  } finally {
    g.fetch = before.fetch;
    if (before.localStorage) Object.defineProperty(globalThis, 'localStorage', before.localStorage); else delete g.localStorage;
  }
});

test('the last reply seen never moves backwards: one seen while the hub is asked is sent, and an older one takes the hub\'s', async () => {
  const store = new Map<string, string>([['fleet.lysica.seen', '55'], ['fleet.unsent', '["lysica.seen"]']]);
  const g = globalThis as Record<string, unknown>;
  const before = { localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), fetch: g.fetch };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } } });
  const sent: string[] = [];
  let asked = 0;
  g.fetch = async (p: string, o: { method: string; body?: string }) => {
    if (o.method === 'PUT') { if (p.endsWith('lysica.seen')) sent.push(String(o.body)); }
    else if (++asked === 2) save('lysica.seen', 60); // the second GET is the one send() makes
    return new Response(JSON.stringify(o.method === 'GET' ? { values: { 'lysica.seen': 50 } } : { ok: true }));
  };
  try {
    await loadSaved();
    await until(() => store.get('fleet.unsent') === '[]');
    assert.deepEqual(sent, ['{"value":60}']);
    save('lysica.seen', 45);
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(sent.length, 1);
    assert.equal(saved('lysica.seen', 0), 50);
  } finally {
    g.fetch = before.fetch;
    if (before.localStorage) Object.defineProperty(globalThis, 'localStorage', before.localStorage); else delete g.localStorage;
  }
});

test('A-25 AC-8: a page that comes back takes the reply another device showed, never an older one, and nothing from a hub that knows of none; one that does not answer is to be asked again', async () => {
  const store = new Map<string, string>([['fleet.lysica.seen', '40']]);
  const before = { localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), fetch: globalThis.fetch };
  let answer = () => new Response(JSON.stringify({ values: { 'lysica.seen': 50 } }));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } } });
  globalThis.fetch = (async () => answer()) as typeof fetch;
  try {
    await seenElsewhere();
    assert.equal(saved('lysica.seen', 0), 50);
    for (const values of [{ 'lysica.seen': 45 }, {}]) {
      answer = () => new Response(JSON.stringify({ values }));
      await seenElsewhere();
      assert.equal(saved('lysica.seen', 0), 50);
    }
    answer = () => new Response('{}', { status: 404 });
    await seenElsewhere();
    answer = () => new Response('{}', { status: 502 });
    await assert.rejects(seenElsewhere());
    answer = () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(seenElsewhere());
    assert.equal(saved('lysica.seen', 0), 50);
  } finally {
    globalThis.fetch = before.fetch;
    if (before.localStorage) Object.defineProperty(globalThis, 'localStorage', before.localStorage); else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
