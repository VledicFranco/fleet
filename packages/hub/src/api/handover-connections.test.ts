// What becomes of the HTTP connections on the public port as a release switches hubs (ADR-006): no request on its way is
// cut, and none is answered by the hub that was replaced, to which every node is offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { attachKeeper } from '../keeper/index.ts';
import { DRIVE_ALL } from '../rules/index.ts';
import { closeAll, closedAfter, owner, sleep, until, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;
/**
 * `w`'s hub run by a keeper: `tell` is the channel, `port` the public port, whose connections are handed to the hub.
 * `release` switches them to the hub of `next`, in the keeper's order.
 */
async function kept(w: World, next?: World) {
  const channel = (x: World) => { const proc = Object.assign(new EventEmitter(), { send: () => true }); attachKeeper(x.hub, x.server, proc); return (t: 'conn' | 'standby' | 'active', socket?: net.Socket) => { proc.emit('message', { t }, socket); }; };
  const tell = channel(w);
  const tellNext = next && channel(next);
  let active = tell;
  // The keeper's public port, as a plain listener that hands every connection to the hub over the "channel".
  // (Over a real channel the hub gets a fresh socket for the handle; here it is the accepted one itself.)
  const sockets = new Set<net.Socket>();
  const front = net.createServer((socket) => { sockets.add(socket); active('conn', socket); front.emit('handed'); });
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  const release = () => { active = tellNext!; tellNext!('active'); tell('standby'); };
  return { tell, release, front, port: (front.address() as AddressInfo).port, close: () => { for (const s of sockets) s.destroy(); return new Promise((r) => front.close(r)); } };
}

/**
 * Two hubs of one fleet behind one public port: the running one still shows n1's session busy, the new one knows it idle.
 * A step that fails here closes what it opened, as the test's `done` would, and fails with its own error first.
 */
async function twoHubs() {
  const old = await world();
  let opened: World | undefined;
  let k: Awaited<ReturnType<typeof kept>> | undefined;
  // The data dir is the second hub's to remove; with none opened, the first one's.
  const done = () => closeAll(() => k?.close(), () => old.done(opened !== undefined), () => opened?.done());
  try {
    const next = opened = await world(old.dir);
    await old.node('busy');
    const n1 = await next.node('idle');
    await until('both hubs to list the session', () => old.hub.sessions.has('s-n1') && next.hub.sessions.has('s-n1'));
    const front = k = await kept(old, next);
    const { cookie } = await owner(old);
    const ask = (path: string, body?: unknown) => fetch(`http://127.0.0.1:${front.port}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      .then(async (r) => ({ status: r.status, sentOn: r.redirected, body: (await r.json()) as Record<string, unknown> }));
    return { old, next, n1, k: front, cookie, ask, done };
  } catch (e) { throw await closedAfter(e, done); }
}

/** A client's connection, byte by byte: what it received, and whether it was closed. */
function dialRaw(port: number) {
  const socket = net.connect(port, '127.0.0.1');
  const c = { socket, got: '', closed: false, ask: (path = '/api/me') => socket.write(`GET ${path} HTTP/1.1\r\nhost: 127.0.0.1\r\n\r\n`), answers: () => c.got.split('HTTP/1.1 ').slice(1) };
  socket.on('data', (d) => { c.got += d; });
  socket.on('error', () => undefined); // a cut connection: `closed` with no answer
  socket.on('close', () => { c.closed = true; });
  return c;
}

test('a hub on standby serves a connection its keeper routes to it (a rollback under way), then closes it', async () => {
  const w = await world();
  const k = await kept(w);
  const get = () => new Promise<string>((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: k.port, path: '/api/me', agent: false, timeout: 60_000 }, (res) => { res.resume(); resolve(`${res.statusCode} ${res.headers.connection}`); });
    req.on('error', (e) => resolve(`error: ${e.message}`));
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
  try {
    k.tell('standby');
    assert.equal(await get(), '401 close', 'served, and its connection closed after the response');
    k.tell('active');
    assert.match(await get(), /^401 /);
  } finally { await k.close(); await w.done(); }
});

test('a request on its way as the hub is told to stand by is answered (ask the new hub), and its connection then closed', async () => {
  const w = await world();
  const k = await kept(w);
  try {
    // On a connection kept open since an earlier answer. Hub and client share this thread, so the hub cannot have read
    // what is sent in the same breath as the word to stand by.
    const open = dialRaw(k.port);
    open.ask();
    await until('the first answer', () => open.got.includes('not logged in'));
    assert.match(open.got, /connection: keep-alive/i);
    open.ask();
    k.tell('standby');
    await until('the kept connection to close', () => open.closed);
    const sentOn = /^307 [^]*connection: close\r\nlocation: \.\/me\r\n/i;
    assert.match(open.answers()[1] ?? 'cut without an answer', sentOn);

    // On a connection handed over just before: nothing of it was read yet. (Node 26 counts that as idle, 24 does not.)
    k.tell('active');
    k.front.once('handed', () => k.tell('standby'));
    const fresh = dialRaw(k.port);
    fresh.ask();
    await until('the fresh connection to close', () => fresh.closed);
    assert.match(fresh.answers()[0] ?? 'cut without an answer', sentOn);
  } finally { await k.close(); await w.done(); }
});

test('a wait open at the switch tells its caller that the connection closes, and asked again it is answered by the new hub', async () => {
  const t = await twoHubs();
  // One connection at most, kept open: as a caller that asks again at once.
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const wait = () => new Promise<{ connection?: string; status?: number; body: { timedOut?: boolean; session?: { state: string } } }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: t.k.port, path: '/api/sessions/s-n1/wait', method: 'POST', agent, headers: { cookie: t.cookie, 'content-type': 'application/json' } }, (res) => {
      let got = '';
      res.on('data', (d) => { got += d; });
      res.on('end', () => resolve({ connection: res.headers.connection, status: res.statusCode, body: JSON.parse(got || '{}') }));
    });
    req.on('error', reject);
    req.end(JSON.stringify({ until: 'idle', timeoutMs: 60_000 }));
  });
  try {
    const open = wait();
    await until('the wait to be open', () => t.old.hub.bus.listenerCount('session:s-n1') === 1);
    t.k.release();
    const first = await open;
    assert.deepEqual([first.connection, first.body.timedOut], ['close', true], 'ended by the switch, with its connection');
    const again = await wait();
    assert.deepEqual([again.status, again.body.timedOut, again.body.session?.state], [200, false, 'idle'], 'the new hub knows the session is idle');
  } finally { agent.destroy(); await t.done(); }
});

test('a request whose body is still coming at the switch is sent on once it is whole, however bad, and not acted on', async () => {
  const t = await twoHubs();
  /** A request whose headers the old hub has read; `send` sends its body. */
  const begun = async (path: string, body: string) => {
    const r = { path, body, answer: undefined as http.IncomingMessage | undefined, failed: '', send: () => { req.end(body); } };
    const read = once(t.old.server, 'request');
    const req = http.request({ host: '127.0.0.1', port: t.k.port, path, method: 'POST', agent: false, headers: { cookie: t.cookie, 'content-type': 'application/json', 'content-length': body.length } }, (res) => { r.answer = res; res.resume(); });
    req.on('error', (e) => { r.failed = e.message; });
    req.flushHeaders();
    await read;
    return r;
  };
  try {
    const wait = await begun('/api/sessions/s-n1/wait', JSON.stringify({ until: 'idle', timeoutMs: 60_000 }));
    const prompt = await begun('/api/sessions/s-n1/prompt', JSON.stringify({ text: 'hello' }));
    const broken = await begun('/api/sessions/s-n1/prompt', '{"text":');
    // One that needs no node: the replaced hub could still do it, and the new one would do it again.
    const drive = await begun('/api/lysica/drive', JSON.stringify({ drive: true }));
    t.k.release();
    for (const [r, status] of [[wait, 200], [prompt, 200], [broken, 400], [drive, 200]] as const) {
      r.send();
      await until('an answer: the replaced hub would hold the wait', () => Boolean(r.answer || r.failed));
      assert.deepEqual([r.failed, r.answer?.statusCode, r.answer?.headers.location, r.answer?.headers.connection], ['', 307, `./${r.path.split('/').at(-1)}`, 'close']);
      assert.equal(t.old.db.setting(DRIVE_ALL), null, 'sent on, and not acted on by the replaced hub');
      const there = await fetch(`http://127.0.0.1:${t.k.port}${r.path}`, { method: 'POST', headers: { cookie: t.cookie, 'content-type': 'application/json' }, body: r.body });
      assert.equal(there.status, status, 'asked again, the new hub answers');
    }
    assert.equal(t.n1.calls.filter((c) => c.method === 'session.submit').length, 1, 'the prompt was sent once');
    assert.equal(t.old.db.recentEvents().filter((e) => e.kind === 'audit.lysica.drive').length, 1, 'the switch was set once, by the new hub');
  } finally { await t.done(); }
});

test('a request the hub had begun to act on at the switch, its body unread, is answered by it: sent on, it would be done twice', async () => {
  const w = await world();
  const proc = Object.assign(new EventEmitter(), { send: () => true });
  let finish: (() => void) | undefined;
  const server = http.createServer((_req, res) => { finish = () => res.end('done'); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  attachKeeper(w.hub, server, proc);
  const c = dialRaw((server.address() as AddressInfo).port);
  try {
    c.socket.write('DELETE /api/x HTTP/1.1\r\nhost: x\r\ncontent-length: 5\r\n\r\n');
    await until('the hub to act on it', () => Boolean(finish));
    proc.emit('message', { t: 'standby' });
    finish!();
    await until('its answer', () => c.got.includes('done') || c.closed);
    assert.match(c.answers()[0] ?? 'cut without an answer', /^200 [^]*connection: close/i);
  } finally { c.socket.destroy(); await new Promise((r) => server.close(r)); await w.done(); }
});

test('a request on a kept connection that the hub would refuse before reading its body is sent on all the same', async () => {
  const w = await world();
  const k = await kept(w);
  try {
    const c = dialRaw(k.port);
    c.ask();
    await until('the first answer', () => c.got.includes('not logged in'));
    k.tell('standby');
    // No cookie: Lysica's routes, which take large bodies, refuse it (401) before they read one.
    const body = JSON.stringify({ drive: true });
    c.socket.write(`POST /api/lysica/drive HTTP/1.1\r\nhost: 127.0.0.1\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\n\r\n${body}`);
    await until('the connection to close', () => c.closed);
    assert.match(c.answers()[1] ?? 'cut without an answer', /^307 [^]*connection: close\r\nlocation: \.\/drive\r\n/i);
  } finally { await k.close(); await w.done(); }
});

test('a connection routed to the hub while it stood by is, once it has the port again, as any other: sent on at the next release', async () => {
  const w = await world();
  const k = await kept(w);
  try {
    k.tell('standby'); // the first release; its hub is gone at once, so the keeper routes here
    const handed = once(k.front, 'handed');
    const c = dialRaw(k.port);
    await handed;
    k.tell('active'); // rolled back
    c.ask();
    await until('the answer', () => c.got.includes('not logged in'));
    assert.match(c.got, /connection: keep-alive/i);
    k.tell('standby'); // the second release
    c.ask('/api/fleet');
    await until('the connection to close', () => c.closed);
    assert.match(c.answers()[1] ?? 'cut without an answer', /^307 [^]*connection: close\r\nlocation: \.\/fleet\r\n/i);
  } finally { await k.close(); await w.done(); }
});

test('a request on a connection kept open since before the switch is answered by the new hub: a wait, a read, a prompt, a workstream and a large body', async () => {
  const t = await twoHubs();
  try {
    await until('the hub being replaced to have n1', () => t.old.hub.linkedNodes().includes('n1'));
    // Five connections, idle at the switch, as fetch keeps them (the page's and the MCP tools' client).
    await Promise.all([1, 2, 3, 4, 5].map(() => t.ask('/api/me')));
    await sleep(1); // fetch takes a connection back on the event loop's next turn: without this it would open new ones
    t.k.release();
    assert.deepEqual(t.old.hub.linkedNodes(), [], 'n1 has left the hub that was replaced');
    const [wait, read, prompt, workstream, large] = await Promise.all([
      t.ask('/api/sessions/s-n1/wait', { until: 'idle', timeoutMs: 60_000 }),
      t.ask('/api/fleet?of=a/b'),
      t.ask('/api/sessions/s-n1/prompt', { text: 'hello' }),
      t.ask('/api/workstreams', { objective: 'Renew the passports', done: 'both are in the drawer' }),
      t.ask('/api/lysica/none', { picture: 'x'.repeat(16 << 20) }),
    ]);
    assert.deepEqual([wait.status, wait.body.timedOut], [200, false], 'the replaced hub would hold it: no node can end a wait there');
    assert.deepEqual((read.body.nodes as Array<{ id: string; online: boolean }>).map((n) => [n.id, n.online]), [['n1', true]], 'the replaced hub would call n1 offline');
    assert.equal(prompt.status, 200, JSON.stringify(prompt.body));
    assert.equal(t.n1.calls.filter((c) => c.method === 'session.submit').length, 1, 'sent once');
    assert.deepEqual([workstream.status, (await t.ask('/api/workstreams')).body.total], [200, 1], 'the replaced hub would refuse to write it (503)');
    assert.equal(large.status, 404, 'read whole before its connection was closed, and answered');
    assert.deepEqual([wait, read, prompt, workstream, large].map((r) => r.sentOn), [true, true, true, true, true], 'each came on a kept connection, and was sent on');
  } finally { await t.done(); }
});

test('a hub on standby still answers for the page\'s files, never to be cached, and for a session\'s secret: their callers cannot be sent on', async () => {
  const w = await world();
  fs.writeFileSync(path.join(w.dir, 'index.html'), 'the page');
  fs.writeFileSync(path.join(w.dir, 'app.js'), 'the bundle');
  const k = await kept(w);
  try {
    // The new hub's page may ask this one for its bundle, by the new bundle's name: kept for five minutes, every reload would
    // pair the two again.
    for (const [ask, answer] of [['/', /^200 [^]*connection: close[^]*the page/i], ['/app.js?v=new', /^200 [^]*connection: close[^]*cache-control: no-store[^]*the bundle/i], ['/api/vault/session/TOKEN?raw', /^503 [^]*connection: close[^]*the vault is not open/i]] as const) {
      k.tell('active');
      const c = dialRaw(k.port);
      c.ask();
      await until('the first answer', () => c.got.includes('not logged in'));
      k.tell('standby');
      c.ask(ask);
      await until('the connection to close', () => c.closed);
      assert.match(c.answers()[1] ?? 'cut without an answer', answer);
    }
  } finally { await k.close(); await w.done(); }
});

test('a hub on standby lets go of a silent connection, and not before the time it told the client', async () => {
  const w = await world();
  w.server.keepAliveTimeout = 1000;
  const k = await kept(w);
  try {
    const silent = dialRaw(k.port);
    const asked = Date.now();
    silent.ask();
    await until('the answer', () => silent.got.includes('not logged in'));
    assert.match(silent.got, /keep-alive: timeout=1\r\n/i);
    k.tell('standby');
    await until('the silent connection to close', () => silent.closed);
    // A lower bound only: a slow computer makes it longer.
    assert.ok(Date.now() - asked >= 1000, `closed ${Date.now() - asked} ms after its request: the client may still have used it`);
    assert.equal(silent.answers().length, 1);
  } finally { await k.close(); await w.done(); }
});

test('an answer still being sent as the hub is told to stand by arrives whole', async () => {
  const w = await world();
  const proc = Object.assign(new EventEmitter(), { send: () => true });
  // Far more than the system buffers for a client that does not read: the hub has ended its answer, not yet sent it.
  const size = 30 << 20;
  const server = http.createServer((_req, res) => { res.end(Buffer.alloc(size)); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  attachKeeper(w.hub, server, proc);
  try {
    const got = await new Promise<string>((resolve) => {
      http.get({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, agent: false }, (res) => {
        proc.emit('message', { t: 'standby' });
        let bytes = 0;
        res.on('data', (d: Buffer) => { bytes += d.length; });
        res.on('error', () => undefined);
        res.on('close', () => resolve(`${bytes} bytes, ${res.complete ? 'complete' : 'cut'}`));
      });
    });
    assert.equal(got, `${size} bytes, complete`);
  } finally { await new Promise((r) => server.close(r)); await w.done(); }
});
