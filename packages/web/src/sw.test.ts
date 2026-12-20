import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

// The real src/sw.js, run in a fake worker scope: its fetch handler against a fetch and a cache the test controls.
const SOURCE = fs.readFileSync(fileURLToPath(new URL('./sw.js', import.meta.url)), 'utf8');
const START_TIMEOUT = 30;
const ORIGIN = 'https://fleet.example.ts.net:7443';
/** A worker that waits on a response that never starts must fail the test, never hang the run. */
const LIMIT = { timeout: 2000 };

type FakeFetch = (req: Request, init?: RequestInit) => Promise<Response>;

function worker(fetchImpl: FakeFetch, cache: Record<string, string>) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const scope = {
    self: { addEventListener: (t: string, h: (e: unknown) => void) => { handlers[t] = h; }, location: { origin: ORIGIN } },
    // As the Cache API: a stored URL matches with its query unless ignoreSearch is set (the shell is stored without one).
    caches: { match: async (r: Request | string, o?: { ignoreSearch?: boolean }) => { const u = new URL(typeof r === 'string' ? r : r.url, ORIGIN); const p = o?.ignoreSearch ? u.pathname : u.pathname + u.search; return p in cache ? new Response(cache[p]) : undefined; } },
    fetch: fetchImpl, Response, Request, URL, AbortController, AbortSignal, setTimeout, clearTimeout,
  };
  const src = SOURCE.replace(/RESPONSE_START_TIMEOUT_MS = \d+/, `RESPONSE_START_TIMEOUT_MS = ${START_TIMEOUT}`);
  assert.notEqual(src, SOURCE, 'sw.js names its timeout RESPONSE_START_TIMEOUT_MS');
  vm.runInNewContext(src, scope);
  /** Dispatch a fetch event: the response the worker answers with, or null when it lets the browser handle it. */
  return (path: string, mode: RequestMode | 'navigate' = 'cors'): Promise<Response> | null => {
    let answer: Promise<Response> | null = null;
    const request = { url: ORIGIN + path, method: 'GET', mode } as unknown as Request;
    handlers.fetch({ request, respondWith: (p: Promise<Response>) => { answer = p; } });
    return answer;
  };
}

const hangs: FakeFetch = (_r, init) => new Promise((_ok, fail) => { init?.signal?.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError'))); });
const CACHE = { '/': 'cached page', '/app.css': 'cached css', '/app.js': 'cached js' };

test('a page load or a shell file whose response never starts gets the cached copy after the timeout', LIMIT, async () => {
  const send = worker(hangs, CACHE);
  assert.equal(await (await send('/', 'navigate'))!.text(), 'cached page');
  assert.equal(await (await send('/app.css'))!.text(), 'cached css');
  assert.equal(await (await send('/app.js'))!.text(), 'cached js');
});

test('a file outside the shell has nothing to fall back to, so it is never timed out', LIMIT, async () => {
  const send = worker(hangs, CACHE);
  const settled = await Promise.race([send('/lysica/hero.webp')!.then(() => true, () => true), new Promise((r) => setTimeout(() => r(false), START_TIMEOUT * 4))]);
  assert.equal(settled, false);
});

test('once a response has started, the timer is gone: a slow download is never cut', LIMIT, async () => {
  let signal: AbortSignal | undefined;
  const send = worker(async (_r, init) => { signal = init?.signal ?? undefined; return new Response('live js'); }, CACHE);
  assert.equal(await (await send('/app.js'))!.text(), 'live js');
  await new Promise((r) => setTimeout(r, START_TIMEOUT * 3));
  assert.equal(signal?.aborted, false);
});

test('a proxy answering 502-504 for a stopped hub gets the cached shell; other answers pass through', LIMIT, async () => {
  for (const status of [502, 503, 504]) {
    const send = worker(async () => new Response('bad gateway', { status }), CACHE);
    assert.equal(await (await send('/', 'navigate'))!.text(), 'cached page', String(status));
  }
  const send = worker(async () => new Response('not found', { status: 404 }), CACHE);
  assert.equal((await send('/gone.js'))!.status, 404);
});

test('the API goes past the worker where the browser can (a page being left loses what it sends through one); whatever that does, the shell is kept', async () => {
  for (const routes of ['taken', 'refused', 'throws', 'unknown'] as const) {
    const handlers: Record<string, (e: unknown) => void> = {};
    let skipped = false, kept = 0;
    vm.runInNewContext(SOURCE, {
      self: { addEventListener: (t: string, h: (e: unknown) => void) => { handlers[t] = h; }, skipWaiting: () => { skipped = true; } },
      caches: { open: async () => ({ addAll: async (all: unknown[]) => { kept = all.length; } }) }, Request: class {}, URLPattern: class { constructor(readonly init: unknown) {} },
    });
    const asked: string[] = [], waits: Array<Promise<unknown>> = [];
    const addRoutes = (r: unknown) => { asked.push(JSON.stringify(r)); if (routes === 'throws') throw new TypeError('no routes'); return routes === 'refused' ? Promise.reject(new TypeError('no such route')) : Promise.resolve(); };
    const install = () => handlers.install({ waitUntil: (p: Promise<unknown>) => waits.push(p), ...(routes === 'unknown' ? {} : { addRoutes }) });
    if (routes === 'throws') assert.throws(install, /no routes/); else install();
    await Promise.all(waits);
    assert.deepEqual([skipped, kept > 0], [true, true], routes);
    assert.deepEqual(asked, routes === 'unknown' ? [] : [JSON.stringify({ condition: { urlPattern: { init: { pathname: '/api/*' } } }, source: 'network' })]);
  }
});

test('the API and the sockets are never touched', () => {
  const send = worker(hangs, CACHE);
  assert.equal(send('/api/me'), null);
  assert.equal(send('/ws'), null);
});

test('the page\'s bundle named by its content (/app.js?v=…) falls back to the cached /app.js', LIMIT, async () => {
  const send = worker(hangs, CACHE);
  assert.equal(await (await send('/app.js?v=0123456789ab'))!.text(), 'cached js');
  assert.equal(await (await send('/app.css?v=ba9876543210'))!.text(), 'cached css');
});

