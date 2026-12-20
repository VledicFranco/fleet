// The server behind every stand-in, asked as the hub asks it: whose request it is by the header, a service broken on
// purpose, a child's two halves, this computer only, and nothing left once it is closed.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import { everyProvider, FakeProviders, type Asked, type ChildProvider, type Mode, type Provider } from './index.ts';

const echo = (name: string, host: string, over: Partial<Provider> = {}): Provider => ({
  name, hosts: [host], answer: ({ url, method, body }: Asked) => ({ status: 201, headers: { 'x-from': name }, body: { method, href: url.href, body } }), ...over,
});

/** One start of a child: what it was told, its mode now, and a way to speak for it. */
interface Started { told: unknown[]; mode(): Mode; say(m: unknown): void; closed: boolean }
function child(): { provider: ChildProvider; started: Started[] } {
  const started: Started[] = [];
  return {
    started,
    provider: {
      name: 'linked', entry: 'plugin-linked/src/adapter/link.ts',
      open: (say, mode) => {
        const s: Started = { told: [], mode, say, closed: false };
        started.push(s);
        say({ say: 'hello' });
        return { said: (m) => { s.told.push(m); say({ heard: m }); }, close: () => { s.closed = true; } };
      },
    },
  };
}

async function stand(t: TestContext, providers: Provider[], children: ChildProvider[] = []) {
  const f = await FakeProviders.start({ providers, children });
  t.after(() => f.close());
  /** A request of the hub's: what it was for goes in the header, the rest in the address. */
  const go = (upstream: string | null, path: string, init: RequestInit = {}) => fetch(`${f.url}${path}`, { ...init, headers: upstream === null ? {} : { 'x-fleet-upstream': upstream } });
  return { f, go };
}

/** The lines a child says, one at a time. */
async function* lines(res: Response): AsyncGenerator<unknown> {
  let left = '';
  for await (const part of res.body!.pipeThrough(new TextDecoderStream())) {
    const all = (left + part).split('\n');
    left = all.pop()!;
    for (const l of all) yield JSON.parse(l);
  }
}
const next = async (from: AsyncGenerator<unknown>) => (await from.next()).value;
const until = async (what: string, ok: () => boolean) => {
  for (let i = 0; i < 100; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); }
  assert.fail(`never: ${what}`);
};

test('a request goes to the service whose host it was for, whole, and is seen', async (t) => {
  const { f, go } = await stand(t, [echo('one', 'api.one.example'), echo('two', 'api.two.example', { answer: () => ({ body: 'plain words' }) })]);
  const res = await go('https://api.one.example', '/v1/things?after=a%2Fb', { method: 'PUT', body: '{"n":1}' });
  assert.deepEqual([res.status, res.headers.get('x-from'), res.headers.get('content-type')], [201, 'one', 'application/json']);
  assert.deepEqual(await res.json(), { method: 'PUT', href: 'https://api.one.example/v1/things?after=a%2Fb', body: '{"n":1}' });
  const two = await go('https://api.two.example', '/');
  assert.deepEqual([two.status, two.headers.get('content-type'), await two.text()], [200, 'text/plain; charset=utf-8', 'plain words']);
  assert.deepEqual(f.seen.map((s) => [s.provider, s.method, s.url, s.body]), [
    ['one', 'PUT', 'https://api.one.example/v1/things?after=a%2Fb', '{"n":1}'], ['two', 'GET', 'https://api.two.example/', ''],
  ]);
});

test('a host nobody stands in for is refused by name, and goes nowhere', async (t) => {
  const { f, go } = await stand(t, [echo('one', 'api.one.example')]);
  for (const host of ['elsewhere.example', 'one.example', 'other.api.one.example', 'api.one.example.evil.example']) {
    const res = await go(`https://${host}`, '/');
    assert.deepEqual([res.status, await res.json()], [502, { error: `no stand-in answers for ${host}` }]);
  }
  assert.equal(f.seen.length, 0);
});

test('no two stand-ins have one name or one host, and a test environment can begin with a connection to each', () => {
  const { providers, children } = everyProvider();
  const all = [...providers, ...children];
  assert.equal(new Set(all.map((p) => p.name)).size, all.length);
  for (const p of all) assert.ok(p.seeds?.length && p.seeds.every((s) => s.plugin && s.title), `${p.name} says what to begin with`);
  const hosts = providers.flatMap((p) => p.hosts);
  assert.equal(new Set(hosts).size, hosts.length);
});

test('POST /mode breaks a service and mends it; each says a failure its own way, or else as the web does', async (t) => {
  const own = echo('own', 'own.example', { fails: (mode) => (mode === 'auth' ? { body: { ok: false } } : null) });
  const { go } = await stand(t, [echo('one', 'one.example'), own]);
  const mode = async (provider: string, m: string) => (await go(null, '/mode', { method: 'POST', body: JSON.stringify({ provider, mode: m }) })).status;
  const says = async (host: string) => { const r = await go(`https://${host}`, '/'); await r.arrayBuffer(); return [r.status, r.headers.get('retry-after')]; };
  for (const [m, one, theirs] of [['auth', [401, null], [200, null]], ['slow', [429, '30'], [429, '30']], ['down', [500, null], [500, null]], ['ok', [201, null], [201, null]]] as const) {
    assert.deepEqual([await mode('one', m), await mode('own', m)], [200, 200]);
    assert.deepEqual([await says('one.example'), await says('own.example')], [one, theirs], m);
  }
  await mode('one', 'down');
  assert.deepEqual(await (await go(null, '/')).json(), { providers: [{ name: 'one', mode: 'down' }, { name: 'own', mode: 'ok' }], seeds: [], seen: 8 });
});

test('an unknown service or mode changes nothing, and neither does a plugin that asks its own service for /mode', async (t) => {
  const { f, go } = await stand(t, [echo('one', 'one.example')]);
  assert.throws(() => f.mode('nobody', 'down'), /no such provider or mode/);
  for (const body of ['{"provider":"nobody","mode":"down"}', '{"provider":"one","mode":"tired"}', 'not json']) assert.equal((await go(null, '/mode', { method: 'POST', body })).status, 500, body);
  assert.equal((await go('https://one.example', '/mode', { method: 'POST', body: '{"provider":"one","mode":"down"}' })).status, 201);
  assert.deepEqual(((await (await go(null, '/')).json()) as { providers: unknown }).providers, [{ name: 'one', mode: 'ok' }]);
});

test('a child has two halves, joined by their id: a line for each thing it says, a POST for each thing it is told', async (t) => {
  const { provider, started } = child();
  const { f, go } = await stand(t, [], [provider]);
  const entry = 'child:plugin-linked/src/adapter/link.ts';
  const tell = async (id: string, m: unknown) => (await go(entry, `/child/said?id=${id}`, { method: 'POST', body: JSON.stringify(m) })).status;
  // The hub does not wait for the first half before it sends the second.
  const early = tell('a', { tell: 'open' });
  await new Promise((r) => setTimeout(r, 100));
  const [a, b] = [lines(await go(entry, '/child?id=a')), lines(await go(entry, '/child?id=b'))];
  assert.equal(await early, 200);
  assert.deepEqual([await next(a), await next(a)], [{ say: 'hello' }, { heard: { tell: 'open' } }]);
  assert.deepEqual(await next(b), { say: 'hello' });
  assert.equal(await tell('b', { n: 2 }), 200);
  assert.deepEqual(await next(b), { heard: { n: 2 } });
  assert.deepEqual(started.map((s) => s.told), [[{ tell: 'open' }], [{ n: 2 }]], 'each hears only what it was told');
  started[0].say({ later: 'é\nx' });
  assert.deepEqual(await next(a), { later: 'é\nx' }, 'a thing it says is one line');
  f.mode('linked', 'auth');
  assert.equal(started[0].mode(), 'auth');
  await a.return(undefined);
  await until('its process ended with the answer', () => started[0].closed);
  assert.equal(started[1].closed, false);
  assert.equal(f.seen.length, 0);
});

test('what a child cannot take is answered with an error, also before its own answer has begun, and ends nothing', async (t) => {
  const { provider, started } = child();
  const { go } = await stand(t, [], [provider]);
  const tell = async (body: string) => (await go(`child:${provider.entry}`, '/child/said?id=a', { method: 'POST', body })).status;
  const early = tell('not json');
  await new Promise((r) => setTimeout(r, 100));
  const said = lines(await go(`child:${provider.entry}`, '/child?id=a'));
  assert.equal(await early, 500);
  assert.equal(await tell('{"n":1}'), 200);
  assert.deepEqual([await next(said), await next(said), started[0].told], [{ say: 'hello' }, { heard: { n: 1 } }, [{ n: 1 }]]);
});

test('a child nobody stands in for is refused', async (t) => {
  const { go } = await stand(t, [], [child().provider]);
  const res = await go('child:plugin-other/src/adapter/link.ts', '/child?id=a');
  assert.deepEqual([res.status, await res.json()], [502, { error: 'no stand-in for plugin-other/src/adapter/link.ts' }]);
});

/** Does anybody listen there? */
const answers = (host: string, port: number) => new Promise<boolean>((done) => {
  const s = net.connect({ host, port, timeout: 1000 });
  const end = (v: boolean) => { s.destroy(); done(v); };
  s.once('connect', () => end(true)).once('timeout', () => end(false)).once('error', () => end(false));
});

test('it listens on this computer alone', async (t) => {
  const { f } = await stand(t, []);
  const { hostname, port } = new URL(f.url);
  assert.equal(hostname, '127.0.0.1');
  assert.equal(await answers(hostname, Number(port)), true);
  const others = Object.values(os.networkInterfaces()).flatMap((all) => all ?? []).filter((i) => i.address !== '127.0.0.1' && !i.scopeid).map((i) => i.address);
  assert.ok(!(await Promise.all(others.map((a) => answers(a, Number(port))))).includes(true), 'reached through another address of this computer');
});

test('closing ends what is still open, its children too, and gives the port back', async (t) => {
  const { provider, started } = child();
  const { f } = await stand(t, [], [provider]);
  const open = lines(await fetch(`${f.url}/child?id=a`, { headers: { 'x-fleet-upstream': `child:${provider.entry}` } }));
  await next(open);
  const port = Number(new URL(f.url).port);
  await f.close();
  assert.equal(started[0].closed, true);
  await assert.rejects(next(open));
  assert.equal(await answers('127.0.0.1', port), false);
  const again = await FakeProviders.start({ providers: [], children: [], port });
  t.after(() => again.close());
  assert.equal(again.url, f.url);
});
