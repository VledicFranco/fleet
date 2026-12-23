// A real hub and server handing over to a new release (ADR-006): what reaches it late is sent on (1012), and right
// after it takes the port it treats every session as typed in, since it cannot know whether the owner was typing.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION } from '@fleet/protocol';
import { EventEmitter } from 'node:events';
import { attachKeeper } from '../keeper/index.ts';
import { arrived, owner, sleep, soon, until, world } from './world.testkit.ts';

// Side by side: each test has a hub, a port and a data folder of its own, and spends its time waiting.
describe('a hand-over', { concurrency: 6 }, () => {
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
  let opened: Awaited<ReturnType<typeof world>> | undefined; // removes the data dir the two share; if never opened, `old` does
  try {
    const next = opened = await world(old.dir);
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
  } finally { try { await old.done(opened !== undefined); } finally { await opened?.done(); } }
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

test('the abilities are told when the hub takes the port, when it loses it (before its nodes leave) and when it is rolled back to', async () => {
  const w = await world();
  const proc = Object.assign(new EventEmitter(), { send: () => true });
  const told: string[] = [];
  const tell = (what: string) => () => { told.push(`${what}, linked: ${w.hub.linkedNodes().join() || 'none'}`); };
  attachKeeper(w.hub, w.server, proc, { serve: tell('serve'), standby: tell('standby') });
  try {
    await w.node('idle');
    assert.deepEqual(told, [], 'on trial: not before it has the port');
    for (const t of ['active', 'standby', 'active']) proc.emit('message', { t });
    assert.deepEqual(told, ['serve, linked: n1', 'standby, linked: n1', 'serve, linked: none']);
  } finally { await w.done(); }
});

test('a hub on standby starts no rotation: a session running out during the hand-over is the new hub\'s to rotate', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy');
    const tried = () => w.db.sessionEvents('s-n1').some((e) => e.kind === 'rotation.unavailable');
    n1.session('limited'); // on its way as the hub goes to standby: the link closes only after it is read
    w.hub.standby();
    await until('the update to reach the hub on standby', () => w.hub.sessions.get('s-n1')?.state === 'limited');
    await sleep(500); // for a rotation, or a prompt queued, which must not come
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
    await until('the rollout to ask n1 to update', () => w.hub.releases.info().rollout?.nodes[0]?.state === 'updating');
    assert.equal(w.hub.releases.info().rollout?.nodes[0]?.state, 'updating');
    w.hub.standby(); // the owner released again: a new hub took the port, and this one hands its nodes over
    await sleep(300);
    n1.close();
    await n1.left();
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
    await n1.left();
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
    await arrived(n1, 'workdirs.list');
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
  const w = await world(undefined, R, undefined, { humanActiveMs: 2_000 }); // the window lasts until she asks, on a busy computer too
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
    n1.close();
  } finally { await w.done(); }
});

test('the owner\'s keys in a terminal hold back the notes of the release before, should a rollback bring its hub back: that one reads no box; focus coming and going is no key', async () => {
  const w = await world();
  try {
    const n1 = await w.node('idle');
    const { base, cookie } = await owner(w);
    // That hub's own reading of the file (its drafts.ts): a draft written less than a day ago holds its notes back, and one whose `sends` is
    // 0 stays until Claude Code starts anew or a prompt it typed goes in.
    const older = w.db.state('terminal.drafts', (v) => v as { at: number; sends: number });
    const holds = () => { const d = older.get('s-n1'); return d !== null && Date.now() - d.at < 24 * 3600_000; };
    const keys = (data: string) => fetch(`http://${base}/api/sessions/s-n1/keys`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', origin: `http://${base}` }, body: JSON.stringify({ data }) });
    assert.equal(holds(), false);
    // What xterm sends by itself as the owner leaves the terminal and comes back (Claude Code asks for focus reports, ?1004h): no key.
    for (const report of ['\u001b[O', '\u001b[I']) assert.equal((await keys(report)).status, 200);
    assert.deepEqual(n1.calls.map((c) => c.method), ['session.input', 'session.input'], 'they reach the terminal');
    assert.equal(holds(), false, 'that hub\'s notes are not held back for them');
    assert.equal((await keys('and also check the invoices')).status, 200);
    assert.deepEqual(n1.calls.map((c) => c.method), ['session.input', 'session.input', 'session.input']);
    assert.equal(holds(), true);
    assert.equal(older.get('s-n1')?.sends, 0, 'no prompt that goes in later is taken to have sent them');
    n1.close();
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
    await n1.left();
    w.hub.activate(); // the new hub failed its watch after rotating it: rolled back here
    // Its hello comes first; its inventory, saying the session is idle on its new account, 250 ms later.
    const again = await w.node('idle', { accounts, before: () => sleep(250) });
    await sleep(1500);
    assert.deepEqual(again.calls.map((c) => c.method).filter((m) => m === 'session.handoff' || m === 'session.submit'), [], 'not handed off a second time');
    again.close();
  } finally { await w.done(); }
});

test('a rotation\'s resume prompt waits for a note of Fleet\'s on its way in, still on file for the next hub, and then for its turn', async () => {
  const w = await world();
  try {
    const n1 = await w.node('idle');
    await until('the session', () => w.hub.sessions.has('s-n1'));
    const onFile = () => Object.keys(JSON.parse(w.db.setting('rotation.pendingResumes') ?? '{}') as object);
    w.hub.telling.set('s-n1', Promise.resolve());
    w.hub.queueResume('s-n1', 'continue');
    const sending = w.hub.sendResume('s-n1');
    assert.deepEqual(onFile(), ['s-n1']);
    n1.session('busy'); // it took the note
    await until('its turn', () => w.hub.sessions.get('s-n1')?.state === 'busy');
    w.hub.telling.delete('s-n1');
    n1.session('idle');
    assert.equal(await sending, true);
    // Without `wait: false`: refused at once there, it would be lost, as it is off the file before it is sent and nothing sends it again.
    assert.deepEqual([n1.calls.filter((c) => c.method === 'session.submit').map((c) => c.params), onFile()], [[{ sessionId: 's-n1', text: 'continue' }], []], 'it waits at its computer for its turn');
    n1.close();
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

test('A-17: the owner\'s prompt Lysica takes on the hub being replaced is theirs there, and the hub that took over does not make the same words theirs again', async () => {
  const old = await world();
  let fresh: Awaited<ReturnType<typeof world>> | null = null;
  const lysica = { id: 'l1', name: 'Lysica', role: 'supervisor' } as const;
  const took = (n: { send(m: Record<string, unknown>): void }) => n.send({ t: 'event', event: { at: new Date().toISOString(), nodeId: 'n1', sessionId: 'l1', kind: 'hook.UserPromptSubmit', data: { prompt: 'Go ahead and deploy' } } });
  /** Who the hubs (one file) say sent the latest prompt she took, once they have recorded `count`. */
  const sender = async (count: number) => {
    await until(`${count} prompts recorded`, () => old.db.sessionEvents('l1').filter((e) => e.kind === 'hook.UserPromptSubmit').length >= count);
    return old.db.sessionEvents('l1').findLast((e) => e.kind === 'hook.UserPromptSubmit')!.data.sentBy;
  };
  try {
    const n = await old.node('idle', { hold: ['session.submit'] });
    n.session('idle', lysica);
    await until('the old hub to know Lysica', () => old.hub.sessions.get('l1')?.state === 'idle');
    const { base, cookie } = await owner(old);
    const sent = fetch(`http://${base}/api/sessions/l1/prompt`, { method: 'POST', headers: { cookie, origin: `http://${base}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Go ahead and deploy' }) })
      .then((r) => r.status, (e: unknown) => String(e)); // settled even if the test fails before it is awaited
    await arrived(n, 'session.submit');
    old.hub.standby(); // a release took the port; her computer's link stays while session.submit waits for its answer
    took(n); // Claude Code took it: its hook goes out on this link before the answer
    assert.equal(await sender(1), 'human');
    n.send({ t: 'rpc.result', id: n.held[0].id, ok: true, result: { accepted: true } });
    assert.equal(await sent, 200);
    fresh = await world(old.dir);
    const n2 = await fresh.node('idle');
    n2.session('idle', lysica);
    await until('the new hub to know Lysica', () => fresh!.hub.sessions.get('l1')?.state === 'idle');
    took(n2); // the same words, later, from somewhere nobody sent them through Fleet
    assert.equal(await sender(2), null, 'sent once, taken once already');
  } finally { try { if (fresh) await fresh.done(true); } finally { await old.done(); } }
});

test('O-18 AC-4: how a release ended, said again by the keeper, is recorded by one hub and left alone by the next on the same data', async () => {
  const old = await world();
  let opened: Awaited<ReturnType<typeof world>> | undefined;
  try {
    const next = opened = await world(old.dir);
    const ended = { t: 'release.event', kind: 'failed', data: { release: 'b'.repeat(40), stage: 'start', error: 'x', id: 'one' } };
    for (const w of [old, next]) {
      const proc = Object.assign(new EventEmitter(), { send: () => true });
      attachKeeper(w.hub, w.server, proc);
      proc.emit('message', { t: 'release.again', at: new Date().toISOString(), ended });
      assert.equal(next.db.recentEvents().filter((e) => e.kind === 'release.failed').length, 1);
    }
  } finally { try { await old.done(opened !== undefined); } finally { await opened?.done(); } }
});
});
