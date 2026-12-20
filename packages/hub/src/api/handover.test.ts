// A real hub and server handing over to a new release (ADR-006): what reaches it late is sent on (1012), and right
// after it takes the port it treats every session as typed in, since it cannot know whether the owner was typing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION } from '@fleet/protocol';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import { attachKeeper } from '../keeper/index.ts';
import { owner, sleep, soon, until, world } from './world.testkit.ts';

/** `w`'s hub run by a keeper: `tell` is the channel, `port` the public port, whose connections are handed to the hub. */
async function kept(w: Awaited<ReturnType<typeof world>>) {
  const proc = Object.assign(new EventEmitter(), { send: () => true });
  attachKeeper(w.hub, w.server, proc);
  const tell = (t: 'standby' | 'active') => { proc.emit('message', { t }); };
  // The keeper's public port, as a plain listener that hands every connection to the hub over the "channel".
  // (Over a real channel the hub gets a fresh socket for the handle; here it is the accepted one itself.)
  const front = net.createServer((socket) => { proc.emit('message', { t: 'conn' }, socket); front.emit('handed'); });
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  return { tell, front, port: (front.address() as AddressInfo).port, close: () => new Promise((r) => front.close(r)) };
}

/** A client's connection, byte by byte: what it received, and whether it was closed. */
function dialRaw(port: number) {
  const socket = net.connect(port, '127.0.0.1');
  const c = { socket, got: '', closed: false, ask: () => socket.write('GET /api/me HTTP/1.1\r\nhost: 127.0.0.1\r\n\r\n'), answers: () => c.got.split('HTTP/1.1 ').slice(1) };
  socket.on('data', (d) => { c.got += d; });
  socket.on('error', () => undefined); // a cut connection: `closed` with no answer
  socket.on('close', () => { c.closed = true; });
  return c;
}

test('a node that reaches a hub already handing over is sent on with 1012, so it redials the new hub at once', async () => {
  const w = await world();
  try {
    assert.equal(await w.dial(), 'open', 'in service: the link stays');
    w.hub.standby();
    assert.equal(w.hub.handingOver, true);
    assert.equal(await w.dial(), 1012);
    w.hub.activate();
    assert.equal(await w.dial(), 'open', 'back in service after a rollback');
  } finally { await w.done(); }
});

test('right after it takes the port, a hub treats every session as typed in, for the typing window', async () => {
  const w = await world();
  try {
    assert.equal(w.hub.humanIsActive('s1'), false);
    w.hub.activate();
    assert.equal(w.hub.humanIsActive('s1'), true, 'the owner may have been typing on the hub before');
    await sleep(250);
    assert.equal(w.hub.humanIsActive('s1'), false);
    w.hub.markHuman('s1');
    assert.equal(w.hub.humanIsActive('s1'), true);
  } finally { await w.done(); }
});

test('a rotation\'s resume prompt outlives the hub that rotated: the hub that replaced it sends it once the session is idle', async () => {
  const old = await world();
  const next = await world(old.dir);
  try {
    const n1 = await old.node('busy');
    old.hub.queueResume('s-n1', 'continue');
    const sending = old.hub.sendResume('s-n1');
    await sleep(600);
    old.hub.standby();
    assert.equal(await sending, null, 'replaced before the session was idle: left to the next hub');
    n1.close();
    next.hub.activate();
    const n2 = await next.node('busy');
    await sleep(700);
    assert.deepEqual(n2.calls, [], 'not while it is busy');
    n2.session('idle');
    for (let i = 0; i < 40 && n2.calls.length === 0; i++) await sleep(100);
    assert.deepEqual(n2.calls, [{ method: 'session.submit', params: { sessionId: 's-n1', text: 'continue' } }]);
    assert.equal(next.db.setting('rotation.pendingResumes'), '{}', 'sent once, then forgotten');
    n2.close();
  } finally { await old.done(true); await next.done(); }
});

test('a session a hub before this one is rotating is not rotated again; a rotation long over holds nothing up', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy');
    const tried = () => w.db.sessionEvents('s-n1').some((e) => e.kind === 'rotation.unavailable');
    w.hub.queueResume('s-n1', 'continue'); // the old hub's handoff, still under way on the node
    n1.session('limited');
    await sleep(400);
    assert.equal(tried(), false, 'not rotated twice');
    n1.session('idle');
    w.db.setSetting('rotation.pendingResumes', JSON.stringify({ 's-n1': { text: 'continue', until: Date.now() - 1 } }));
    n1.session('limited');
    for (let i = 0; i < 20 && !tried(); i++) await sleep(100);
    assert.equal(tried(), true, 'an entry past its time does not stop the next rotation (here: no spare account)');
    n1.close();
  } finally { await w.done(); }
});

test('a hub on standby serves a connection its keeper routes to it (a rollback under way), then closes it', async () => {
  const w = await world();
  const k = await kept(w);
  const get = () => new Promise<string>((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: k.port, path: '/api/me', agent: false, timeout: 3000 }, (res) => { res.resume(); resolve(`${res.statusCode} ${res.headers.connection}`); });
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

test('a request on its way as the hub is told to stand by is answered, and its connection then closed', async () => {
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
    assert.match(open.answers()[1] ?? 'cut without an answer', /^401 [^]*connection: close[^]*not logged in/i);

    // On a connection handed over just before: nothing of it was read yet. (Node 26 counts that as idle, 24 does not.)
    k.tell('active');
    k.front.once('handed', () => k.tell('standby'));
    const fresh = dialRaw(k.port);
    fresh.ask();
    await until('the fresh connection to close', () => fresh.closed);
    assert.match(fresh.answers()[0] ?? 'cut without an answer', /^401 [^]*connection: close/i);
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

test('a node that went to sleep is linked but silent: the canary does not count it among the nodes to get back', async () => {
  const w = await world();
  try {
    const awake = await w.node('idle', { nodeId: 'awake' });
    const asleep = await w.node('idle', { nodeId: 'asleep', autoPong: false });
    assert.deepEqual(w.hub.linkedNodes().sort(), ['asleep', 'awake']);
    assert.deepEqual(await w.hub.respondingNodes(500), ['awake']);
    awake.close();
    asleep.close();
  } finally { await w.done(); }
});

test('the keeper\'s health check hears only the nodes that answer a ping: a silent one is not waited for by the watch', async () => {
  const w = await world();
  const sent: Array<{ t: string }> = [];
  const proc = Object.assign(new EventEmitter(), { send: (m: { t: string }) => { sent.push(m); return true; } });
  attachKeeper(w.hub, w.server, proc);
  try {
    const awake = await w.node('idle', { nodeId: 'awake' });
    const asleep = await w.node('idle', { nodeId: 'asleep', autoPong: false });
    assert.deepEqual(w.hub.linkedNodes().sort(), ['asleep', 'awake'], 'both linked');
    proc.emit('message', { t: 'health?', id: 7 });
    // The channel gives each ping 2 s.
    for (let i = 0; i < 200 && !sent.some((m) => m.t === 'health'); i++) await sleep(25);
    assert.deepEqual(sent.find((m) => m.t === 'health'), { t: 'health', id: 7, ok: true, detail: '', nodes: ['awake'], restarting: [] });
    awake.close();
    asleep.close();
  } finally { await w.done(); }
});

test('a hub on standby starts no rotation: a session running out during the hand-over is the new hub\'s to rotate', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy');
    const tried = () => w.db.sessionEvents('s-n1').some((e) => e.kind === 'rotation.unavailable');
    n1.session('limited'); // on its way as the hub goes to standby: the link closes only after it is read
    w.hub.standby();
    await sleep(500);
    assert.equal(w.hub.sessions.get('s-n1')?.state, 'limited', 'the update reached the hub on standby');
    assert.equal(tried(), false, 'not rotated by the hub being replaced');
    assert.equal(w.db.setting('rotation.pendingResumes') ?? '{}', '{}', 'no prompt queued for a hub that already looked');
    n1.close();
  } finally { await w.done(); }
});

test('a rotation a hub before this one left behind is taken up once its time is up, if the session is still limited', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy');
    const tried = () => w.db.sessionEvents('s-n1').some((e) => e.kind === 'rotation.unavailable');
    // The old hub's handoff failed after it went to standby: its entry stays, and the session is still limited here.
    w.db.setSetting('rotation.pendingResumes', JSON.stringify({ 's-n1': { text: 'continue', until: Date.now() + 300 } }));
    n1.session('limited');
    await sleep(200);
    assert.equal(tried(), false, 'not while that rotation may still finish');
    for (let i = 0; i < 40 && !tried(); i++) await sleep(100);
    assert.equal(tried(), true, 'rotated once its time was up (here: no spare account)');
    n1.close();
  } finally { await w.done(); }
});

test('rolled back to, a hub resumes its rollout once the nodes it still had to move are back, and moves them', async () => {
  const R = 'f'.repeat(40);
  const w = await world(undefined, R);
  w.hub.releases.keeper = { release: async () => ({ release: R, current: true }) };
  const asNode = { hello: { release: 'a'.repeat(40), keeper: true }, results: { 'node.update': { started: true } } };
  try {
    const n1 = await w.node('idle', asNode);
    assert.equal(n1.welcome.release, R, 'the welcome says what the hub runs');
    w.hub.releases.committed(R, null);
    await sleep(300);
    assert.equal(w.hub.releases.info().rollout?.nodes[0]?.state, 'updating');
    w.hub.standby(); // the owner released again: a new hub took the port, and this one hands its nodes over
    await sleep(300);
    n1.close();
    await sleep(200);
    w.hub.activate(); // the new hub failed its canary: rolled back to this one
    await sleep(300); // the node redials a moment later
    const again = await w.node('idle', asNode);
    for (let i = 0; i < 30 && w.hub.releases.info().rollout?.state !== 'running'; i++) await sleep(100);
    const r = w.hub.releases.info().rollout;
    assert.deepEqual(r?.nodes.map((n) => `${n.name}:${n.state}`), ['n1:updating'], `not skipped as offline: ${JSON.stringify(r)}`);
    for (let i = 0; i < 20 && !again.calls.some((c) => c.method === 'node.update'); i++) await sleep(100);
    assert.equal(again.calls.filter((c) => c.method === 'node.update').length, 1, 'asked again');
    w.hub.standby(); // ends the rollout's wait for the node's outcome
    again.close();
  } finally { await w.done(); }
});

test('rolled back to, a hub rotates a session that ran out while it was on standby', async () => {
  const w = await world();
  try {
    const tried = () => w.db.sessionEvents('s-n1').some((e) => e.kind === 'rotation.unavailable');
    const n1 = await w.node('busy');
    n1.session('limited'); // runs out as the hub goes to standby: the new hub would rotate it
    w.hub.standby();
    await sleep(500);
    assert.equal(tried(), false, 'not by the hub on standby');
    n1.close();
    await sleep(200);
    w.hub.activate(); // the new hub died before it could: this one has the port again, and the node redials
    const again = await w.node('limited');
    for (let i = 0; i < 30 && !tried(); i++) await sleep(100);
    assert.equal(tried(), true, 'rotated once its node was back (here: no spare account)');
    again.close();
  } finally { await w.done(); }
});

test('rolled back to before the hand-over closed a node\'s link, a hub rotates a session that ran out on that link', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy', { accounts: [{ id: 'a2', status: 'depleted' }, { id: 'a3', status: 'ready' }], hold: ['workdirs.list'] });
    void w.hub.rpc('n1', 'workdirs.list', { query: '' }, 60_000).catch(() => undefined); // in flight: the link stays open
    await sleep(100);
    w.hub.standby();
    n1.session('limited'); // runs out during the hand-over: missed here
    await sleep(500);
    assert.equal(n1.calls.some((c) => c.method === 'session.handoff'), false, 'not by the hub on standby');
    w.hub.activate(); // the new hub died within the 5 s: rolled back here, and the link never closed
    for (let i = 0; i < 30 && !n1.calls.some((c) => c.method === 'session.handoff'); i++) await sleep(100);
    assert.ok(n1.calls.some((c) => c.method === 'session.handoff'), 'rotated: no inventory will come on a link that stayed open');
    n1.session('idle'); // on its new account: the hub sends the resume prompt and the rotation is complete
    const complete = () => w.db.sessionEvents('s-n1').some((e) => e.kind === 'rotation.complete');
    for (let i = 0; i < 30 && !complete(); i++) await sleep(100);
    assert.ok(complete(), 'and carried on');
    n1.close();
  } finally { await w.done(); }
});

test('a rotation whose handoff the hand-over cut short is not reported failed by the hub on standby', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy', { accounts: [{ id: 'a2', status: 'depleted' }, { id: 'a3', status: 'ready' }], hold: ['session.handoff'] });
    n1.session('limited');
    for (let i = 0; i < 30 && !n1.calls.some((c) => c.method === 'session.handoff'); i++) await sleep(100);
    assert.ok(n1.calls.some((c) => c.method === 'session.handoff'), 'the handoff is under way on the node');
    w.hub.standby(); // the link closes after the call's 5 s: the node may still finish it
    await sleep(5600);
    const kinds = w.db.sessionEvents('s-n1').map((e) => e.kind);
    assert.equal(kinds.includes('rotation.failed'), false, `the node may finish it: ${kinds.join(', ')}`);
    assert.notEqual(w.db.setting('rotation.pendingResumes') ?? '{}', '{}', 'its resume prompt is left to the hub that has the port');
    n1.close();
  } finally { await w.done(); }
});

test('a node link opened before the hand-over that says hello after it is sent on (1012), not welcomed', async () => {
  const w = await world();
  try {
    const port = (w.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/node`, { headers: { authorization: 'Bearer node-token' } });
    await new Promise((r) => ws.once('open', r));
    w.hub.standby();
    const got: string[] = [];
    ws.on('message', (raw) => got.push(String(raw)));
    const code = new Promise<number>((r) => ws.once('close', r));
    ws.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL_VERSION, nodeId: 'late', name: 'late', hostname: 'h', os: 'test', version: '0', claudeVersion: null, roots: [] }));
    assert.equal(await code, 1012);
    assert.deepEqual(got, [], 'no welcome');
    assert.equal(w.hub.nodes.get('late')?.online ?? false, false);
  } finally { await w.done(); }
});

test('keystrokes in a terminal hold a supervisor release back; a prompt sent whole (the chat with Lysica) does not', async () => {
  const R = 'f'.repeat(40);
  const w = await world(undefined, R);
  w.hub.releases.keeper = { release: async () => ({ release: R, current: false }) };
  try {
    const n1 = await w.node('idle');
    const { base, cookie } = await owner(w);
    w.hub.releases.allowSupervisor(true);
    const sent = await fetch(`http://${base}/api/sessions/s-n1/prompt`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'release main, please' }) });
    assert.equal(sent.status, 200);
    assert.equal((await w.hub.releases.request('main', 'supervisor')).release, R, 'asked by a prompt: she may release');
    const ws = new WebSocket(`ws://${base}/ws`, { headers: { cookie } });
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ t: 'input', sessionId: 's-n1', data: 'x' }));
    for (let i = 0; i < 20 && !n1.calls.some((c) => c.method === 'session.input'); i++) await sleep(50);
    await assert.rejects(w.hub.releases.request('main', 'supervisor'), (e: Error & { status?: number }) => e.status === 409 && /owner is typing/.test(e.message));
    ws.close();
    n1.close();
  } finally { await w.done(); }
});

test('a message the owner left half written in a terminal is known to the hub of the next release, until it is sent or Claude Code starts anew', async () => {
  const old = await world();
  const next = await world(old.dir); // started for its canary while the old one serves
  try {
    const n1 = await old.node('idle');
    const { base, cookie } = await owner(old);
    const ws = new WebSocket(`ws://${base}/ws`, { headers: { cookie } });
    await new Promise((r) => ws.once('open', r));
    const keys = async (data: string) => { const before = n1.calls.length; ws.send(JSON.stringify({ t: 'input', sessionId: 's-n1', data })); await until('the keys to reach the node', () => n1.calls.length > before); };
    const event = async (kind: string) => { const heard = new Promise<void>((r) => old.hub.bus.on('event', (e: { kind: string }) => { if (e.kind === kind) r(); })); n1.send({ t: 'event', event: { at: new Date().toISOString(), kind, sessionId: 's-n1', actor: null, data: {} } }); await heard; };
    await keys('tell the build ses');
    assert.equal(next.hub.drafts.has('s-n1'), true, 'the new hub, which saw no key, knows');
    await event('hook.UserPromptSubmit');
    assert.equal(next.hub.drafts.has('s-n1'), true, 'an earlier message, queued while it worked, went in');
    await keys('sion\r');
    await event('hook.UserPromptSubmit');
    assert.equal(next.hub.drafts.has('s-n1'), false, 'sent');
    await keys('again');
    await event('hook.SessionStart');
    assert.equal(next.hub.drafts.has('s-n1'), false, 'started again: its box is empty');
    n1.session('gate');
    await until('the question', () => old.hub.sessions.get('s-n1')?.state === 'gate');
    await keys('1');
    assert.equal(next.hub.drafts.has('s-n1'), false, 'the answer to a question is no message');
    ws.close();
    n1.close();
  } finally { await old.done(true); await next.done(); }
});

test('a prompt of the owner\'s waits for Fleet\'s own note on its way in; prompts of anyone else are judged and typed as before', async () => {
  const w = await world();
  try {
    const n1 = await w.node('idle', { hold: ['session.submit'] });
    const { base, cookie } = await owner(w);
    const texts = () => n1.calls.filter((c) => c.method === 'session.submit').map((c) => c.params.text);
    const took = () => { const { id } = n1.held.shift()!; n1.send({ t: 'rpc.result', id, ok: true, result: { accepted: true } }); };
    const post = (route: string, body: object) => fetch(`http://${base}/api/sessions/s-n1/${route}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', origin: `http://${base}` }, body: JSON.stringify(body) });
    const prompt = (text: string) => post('prompt', { text });
    let noted!: () => void;
    w.hub.telling.set('s-n1', new Promise<void>((r) => { noted = r; }));
    const sent = prompt('the owner\'s words');
    await sleep(100);
    assert.deepEqual(texts(), [], 'not typed behind the note');
    w.hub.telling.delete('s-n1');
    noted();
    await until('the prompt to reach the node', () => texts().length === 1);
    const second = prompt('and more');
    await until('the next one, which waits for no prompt of theirs', () => texts().length === 2);
    took(); took();
    assert.deepEqual([(await sent).status, (await second).status], [200, 200]);
    // A key of the owner's in the terminal, then a message from the page: it took whatever stood there with it.
    assert.equal((await post('keys', { data: '\u001b' })).status, 200);
    assert.equal(w.hub.drafts.has('s-n1'), true);
    const third = prompt('from the page');
    await until('the third', () => texts().length === 3);
    took();
    await third;
    assert.equal(w.hub.drafts.has('s-n1'), false);
    // An Enter its computer never got sent nothing, so a message that goes in later is not the owner's half one.
    assert.equal((await post('keys', { data: 'half' })).status, 200);
    n1.close();
    await until('the node to be gone', () => w.hub.nodes.get('n1')?.online === false);
    assert.equal((await post('keys', { data: '\r' })).status, 503);
    w.hub.bus.emit('event', { kind: 'hook.UserPromptSubmit', sessionId: 's-n1', nodeId: 'n1', data: {} });
    assert.equal(w.hub.drafts.has('s-n1'), true);
  } finally { await w.done(); }
});

test('rolled back to, a hub reads a missed rotation from the node\'s inventory: one the other hub did is not done again', async () => {
  const w = await world();
  try {
    const accounts = [{ id: 'a2', status: 'depleted' }, { id: 'a3', status: 'ready' }];
    const n1 = await w.node('busy', { accounts });
    n1.session('limited'); // runs out as the hub goes to standby: missed here, rotated by the new hub
    w.hub.standby();
    await sleep(300);
    n1.close();
    await sleep(200);
    w.hub.activate(); // the new hub failed its watch after rotating it: rolled back here
    // Its hello comes first; its inventory, saying the session is idle on its new account, 250 ms later.
    const again = await w.node('idle', { accounts, inventoryDelayMs: 250 });
    await sleep(1500);
    assert.deepEqual(again.calls.map((c) => c.method).filter((m) => m === 'session.handoff' || m === 'session.submit'), [], 'not handed off a second time');
    again.close();
  } finally { await w.done(); }
});

test('a rotation\'s resume prompt waits while its session must not be typed into (Lysica restarting), then goes', async () => {
  const w = await world();
  try {
    const n1 = await w.node('idle');
    let restarting = true;
    w.hub.submitRefusal = (s) => (restarting && s.id === 's-n1' ? 'restarting' : null);
    w.hub.queueResume('s-n1', 'continue');
    const sending = w.hub.sendResume('s-n1');
    await sleep(700);
    assert.equal(n1.calls.some((c) => c.method === 'session.submit'), false, 'held while she restarts');
    assert.equal(w.hub.hasPendingResume('s-n1'), true);
    restarting = false;
    assert.equal(await soon(sending, 2000), true);
    assert.deepEqual(n1.calls.filter((c) => c.method === 'session.submit').map((c) => c.params.text), ['continue']);
    assert.equal(w.hub.hasPendingResume('s-n1'), false);
    n1.close();
  } finally { await w.done(); }
});
