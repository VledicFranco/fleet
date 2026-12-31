// The owner's pictures for a session, on a real hub and server with a stand-in node: who may send one, what is one, how it goes to its
// computer, and the message it goes with, once however often it is sent. The node's own part: node session/pictures.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import v8 from 'node:v8';
import vm from 'node:vm';
import { NO_PICTURE, NOT_BACK_YET, PICTURE_MAX, PICTURE_PIECE, PICTURES_MAX, PICTURES_OLD_NODE, type Counted } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { onFile } from './digest.testkit.ts';
import { WAITING_MAX } from './pictures.ts';
import { arrived, owner, until, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;
type Node = Awaited<ReturnType<World['node']>>;
const png = (size = 64): Buffer => { const b = Buffer.alloc(size, 7); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); return b; };
const idOf = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 32);
const DONE = { 'session.picture': { got: 0, done: true } }, TAKES = { hello: { pictures: true } }, ID = 'a'.repeat(32);
const IT = { mark: 'm1', caption: 'what is this?', pictures: [ID] };

async function at(w: World) {
  const { base, cookie } = await owner(w);
  const post = async (what: string, body: object, as: Record<string, string> = { cookie, origin: `http://${base}` }) => {
    const r = await fetch(`http://${base}/api/sessions/s-n1/${what}`, { method: 'POST', headers: { 'content-type': 'application/json', ...as }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  };
  return { post, send: (b: Buffer, as?: Record<string, string>, more: object = {}) => post('pictures', { data: b.toString('base64'), ...more }, as) };
}
const asked = (n: Node) => n.calls.map((c) => c.method);
const audits = (w: World) => w.db.sessionEvents('s-n1').filter((e) => e.kind.startsWith('audit.')).map((e) => [e.kind, { ...e.data, waitedMs: undefined }] as const);

test('nobody but the owner sends one or a message with one: not the supervisor, not a session\'s token, not nobody; its computer is asked for nothing', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { ...TAKES, results: DONE }), { post, send } = await at(w), { secrets } = loadSecrets(w.dir, {});
    const her = { authorization: `Bearer ${secrets.apiToken}` };
    for (const [as, status] of [[her, 403], [{ authorization: 'Bearer a-vault-token' }, 401], [{}, 401]] as const) {
      assert.equal((await send(png(), as)).status, status);
      assert.equal((await post('prompt', IT, as)).status, status);
      assert.equal((await post('prompt', { text: 'look', pictures: [ID] }, as)).status, status, 'without a mark');
      // Nor is a body as large as a picture's read for them: it is refused as too large for anybody, or cut off, before its route says who may.
      const large = await send(png(2 << 20), as).catch(() => ({ status: 0 }));
      assert.ok([0, 413].includes(large.status), String(large.status));
    }
    assert.deepEqual([asked(n), audits(w)], [[], []]);
  } finally { await w.done(); }
});

test('what one is, its bytes say: not a name, not a type somebody claims; what is none, or too large, never reaches its computer', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { ...TAKES, results: DONE }), { post, send } = await at(w);
    const html = await send(Buffer.from('<script>1</script>'), undefined, { type: 'image/png', name: 'x.png' });
    assert.deepEqual([html.status, html.body.error], [415, NO_PICTURE]);
    assert.equal((await send(png(PICTURE_MAX + 1))).status, 413);
    assert.equal((await post('pictures', {})).status, 400);
    assert.deepEqual(asked(n), []);
    const b = png(), took = await send(b, undefined, { type: 'text/html', name: '../../x.sh' });
    assert.deepEqual(took, { status: 200, body: { id: idOf(b), type: 'image/png', bytes: b.length } });
    assert.deepEqual(n.calls.map((c) => c.params), [{ sessionId: 's-n1', id: idOf(b), size: b.length, from: 0, data: b.toString('base64') }]);
    // On record: that one came, what it is and its size; neither what is in it nor a name.
    assert.deepEqual(audits(w), [['audit.picture', { type: 'image/png', bytes: b.length, waitedMs: undefined }]]);
    assert.equal(/x\.sh/.test(onFile(w)), false);
  } finally { await w.done(); }
});

test('a large one goes in pieces, each from where its computer has got to; one it gets no further with is given up; two go one after another', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { ...TAKES, hold: ['session.picture'] }), { send } = await at(w), b = png(PICTURE_PIECE * 2 + 5);
    const says = async (nth: number, result: object) => { await until(`piece ${nth}`, () => n.held.length === nth); n.send({ t: 'rpc.result', id: n.held[nth - 1].id, ok: true, result }); };
    const sent = send(b);
    await arrived(n, 'session.picture');
    const other = send(png(9));
    await says(1, { got: PICTURE_PIECE, done: false });
    await says(2, { got: 100, done: false }); // it had lost some: it goes on from there
    await says(3, { got: 100 + PICTURE_PIECE, done: false });
    await says(4, { got: b.length, done: true });
    assert.equal((await sent).status, 200);
    const mine = n.calls.filter((c) => c.params.id === idOf(b)).map((c) => ({ from: c.params.from, bytes: Buffer.from(String(c.params.data), 'base64') }));
    assert.deepEqual(mine.map((p) => p.from), [0, PICTURE_PIECE, 100, 100 + PICTURE_PIECE]);
    for (const p of mine) assert.deepEqual(p.bytes, b.subarray(Number(p.from), Number(p.from) + PICTURE_PIECE));
    for (let i = 5; i < 9; i++) await says(i, { got: 0, done: false });
    assert.equal((await other).status, 502);
    assert.equal(n.calls.findIndex((c) => c.params.id !== idOf(b)), 4, 'the other one waited for this one');
  } finally { await w.done(); }
});

test('whatever its computer says, a picture ends: one that gets on by a byte each time, or says that it has more than there is, is given up', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { ...TAKES, hold: ['session.picture'] }), { send } = await at(w);
    const says = async (nth: number, got: unknown) => { await until(`piece ${nth}`, () => n.held.length === nth); n.send({ t: 'rpc.result', id: n.held[nth - 1].id, ok: true, result: { got, done: false } }); };
    const slow = send(png(PICTURE_PIECE + 100));
    for (let i = 1; i <= 4; i++) await says(i, i);
    assert.equal((await slow).status, 502);
    let nth = 4;
    for (const got of [65, 1e9, -1, 1.5, 'x']) {
      const wrong = send(png(64));
      await says(++nth, got);
      assert.equal((await wrong).status, 502, String(got));
    }
    assert.equal(n.held.length, nth, 'and is asked no more');
  } finally { await w.done(); }
});

test('a computer from before pictures is sent none, and a message with one is refused with what to do; it is told as it is, never typed without it', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { results: DONE }), { post, send } = await at(w);
    for (const r of [await send(png()), await post('prompt', IT)]) assert.deepEqual([r.status, r.body.error], [409, PICTURES_OLD_NODE]);
    assert.deepEqual(asked(n), []);
  } finally { await w.done(); }
  // One that was rolled back since it said that it takes them.
  const back = await world();
  try {
    const no = (method: string) => ({ [method]: `unknown method ${method}` });
    const n = await back.node('idle', { ...TAKES, refuse: { ...no('session.picture'), ...no('session.pictured') } }), { post, send } = await at(back);
    for (const r of [await send(png()), await post('prompt', IT)]) assert.deepEqual([r.status, r.body.error], [409, PICTURES_OLD_NODE]);
    assert.deepEqual(asked(n), ['session.picture', 'session.pictured'], 'and its words never went in by another way');
  } finally { await back.done(); }
});

test('a message with pictures: once however often it is sent, on record with how many and how large; its words may be left out', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { ...TAKES, results: { 'session.pictured': { accepted: true, pictures: [64, 9] } } }), { post } = await at(w), two = [ID, 'b'.repeat(32)], rpc = w.hub.rpc, waits: unknown[] = [];
    w.hub.rpc = ((...a: Parameters<typeof rpc>) => { waits.push([a[1], a[3]]); return rpc.apply(w.hub, a); }) as typeof rpc;
    const ok = { status: 200, body: { accepted: true, pictures: [64, 9], mark: 'm1' } };
    assert.deepEqual([await post('prompt', { ...IT, pictures: [...two, ID] }), await post('prompt', { ...IT, pictures: two })], [ok, ok]);
    assert.deepEqual(n.calls.map((c) => [c.method, { ...c.params, age: 0 }]), [['session.pictured', { sessionId: 's-n1', text: 'what is this?', pictures: two, mark: 'm1', age: 0 }]]);
    // Longer than the node takes to wait for its turn, for the images and for Claude's hook, and shorter than the page waits.
    assert.deepEqual(waits, [['session.pictured', 50_000]]);
    assert.equal((await post('prompt', { ...IT, pictures: [ID] })).status, 409, 'the mark of another message');
    assert.equal((await post('prompt', { mark: 'm1', words: 'what is this?' })).status, 409, 'nor its words without them');
    assert.equal((await post('prompt', { mark: 'm2', pictures: two })).status, 200);
    assert.equal(n.calls.at(-1)?.params.text, '');
    assert.deepEqual(audits(w), [['audit.prompt', { text: 'what is this?', accepted: true, pictures: [64, 9], waitedMs: undefined }], ['audit.prompt', { text: '', accepted: true, pictures: [64, 9], waitedMs: undefined }]]);
  } finally { await w.done(); }
});

test('its answer lost, its computer is asked what became of it, and it is not typed again', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { ...TAKES, hold: ['session.pictured'], results: { 'session.marked': { accepted: true, pictures: [64] } } }), { post } = await at(w);
    const first = post('prompt', IT);
    await arrived(n, 'session.pictured');
    n.close();
    assert.notEqual((await first).status, 200);
    const again = await w.node('idle', { ...TAKES, results: { 'session.marked': { accepted: true, pictures: [64] } } });
    assert.deepEqual(await post('prompt', IT), { status: 200, body: { accepted: true, pictures: [64], mark: 'm1' } });
    assert.deepEqual(asked(again), ['session.marked']);
  } finally { await w.done(); }
});

test('what is no message with pictures is refused whole: no mark, words in the place of its caption, names that are no ids, too many; nor does any but a worker take one', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { ...TAKES, results: DONE }), { post, send } = await at(w);
    const status = async (body: object) => (await post('prompt', body)).status;
    assert.equal(await status({ text: 'look', pictures: [ID] }), 400);
    assert.equal(await status({ mark: 'm1', words: 'look', pictures: [ID] }), 400);
    for (const pictures of [[], ['../x'], [`${ID}.png`], [1], 'x', {}]) assert.equal(await status({ mark: 'm1', pictures }), 400, JSON.stringify(pictures));
    assert.equal(await status({ mark: 'm1', pictures: Array.from({ length: PICTURES_MAX + 1 }, (_, i) => i.toString(16).padStart(32, '0')) }), 413);
    n.session('idle', { role: 'supervisor' });
    await n.heard();
    assert.equal(await status(IT), 409);
    assert.equal((await send(png())).status, 409);
    assert.deepEqual(asked(n), []);
  } finally { await w.done(); }
});

test('a few wait for one computer: past that one is refused with what to do; one whose page has left goes nowhere, and makes room at once; another computer has a line of its own', async () => {
  const w = await world();
  try {
    let left = 0;
    w.server.on('request', (_req, res) => { res.once('close', () => { if (!res.writableFinished) left++; }); });
    const n = await w.node('idle', { ...TAKES, hold: ['session.picture'] }), other = await w.node('idle', { ...TAKES, nodeId: 'n2', results: DONE }), { base, cookie } = await owner(w);
    const send = (size: number, to = 's-n1') => {
      const cut = new AbortController(), b = png(size), it = { id: idOf(b), status: 0, error: undefined as unknown, leave: () => cut.abort(), over: Promise.resolve() };
      it.over = fetch(`http://${base}/api/sessions/${to}/pictures`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: `http://${base}` }, body: JSON.stringify({ data: b.toString('base64') }), signal: cut.signal })
        .then(async (r) => { it.error = (await r.json() as { error?: string }).error; it.status = r.status; }, () => { it.status = -1; });
      return it;
    };
    const first = send(100);
    await arrived(n, 'session.picture');
    const all = Array.from({ length: WAITING_MAX + 1 }, (_, i) => send(200 + i));
    await until('one more than may wait to be refused', () => all.some((x) => x.status));
    const refused = all.filter((x) => x.status), waiting = all.filter((x) => !x.status);
    assert.deepEqual(refused.map((x) => [x.status, x.error]), [[503, 'too many images are on their way to that computer already: try this one again in a moment']]);
    assert.equal(waiting.length, WAITING_MAX);
    const elsewhere = send(300, 's-n2');
    await elsewhere.over;
    assert.deepEqual([elsewhere.status, other.calls.length], [200, 1]);
    // Its page gives it up: another one has its place.
    const [gave, ...stay] = waiting;
    gave.leave();
    await until('the hub to see that its page has left', () => left === 1);
    const late = send(400), last = send(401);
    await until('one of the two to be refused', () => late.status !== 0 || last.status !== 0);
    const came = [first, ...stay, late.status ? last : late];
    assert.deepEqual([late.status, last.status].sort(), [0, 503]);
    for (let i = 1; i <= came.length; i++) {
      await until(`picture ${i}`, () => n.held.length === i);
      n.send({ t: 'rpc.result', id: n.held[i - 1].id, ok: true, result: { got: 0, done: true } });
    }
    await Promise.all(came.map((x) => x.over));
    assert.deepEqual(came.map((x) => x.status), came.map(() => 200));
    assert.deepEqual(n.calls.map((c) => String(c.params.id)).sort(), came.map((x) => x.id).sort(), 'each once, and the one that was given up never');
    assert.equal(audits(w).length, came.length);
    // Nothing goes there now: the next one waits for nobody.
    const next = send(500);
    await until('the next one', () => n.held.length === came.length + 1);
    n.send({ t: 'rpc.result', id: n.held.at(-1)!.id, ok: true, result: { got: 0, done: true } });
    await next.over;
    assert.equal(next.status, 200);
  } finally { await w.done(); }
});

test('a hub that has just started refuses none for a computer that dials it later than the page did: each is to be sent again, takes no place in the line meanwhile and is no fault; later it is refused', async () => {
  const w = await world();
  try {
    const { base, cookie } = await owner(w);
    const counted = async () => (await (await fetch(`http://${base}/api/observe`, { headers: { cookie } })).json() as Counted).days.flatMap((d) => d.calls).filter((c) => c.route.endsWith('/pictures')).map((c) => [c.refused, c.failed]);
    const NOT_YET = { status: 504, body: { error: NOT_BACK_YET } }, gone = await w.node('idle', { ...TAKES, hold: ['session.picture'] }), { send } = await at(w);
    // One goes there and one waits behind it as its link ends: of the first nobody knows, and the second is not refused as its turn comes.
    const first = send(png(100));
    await arrived(gone, 'session.picture');
    let read = 0;
    w.server.on('request', (req) => { req.once('end', () => { read++; }); });
    const second = send(png(101));
    await until('the hub to have read the second', () => read === 1);
    gone.close();
    assert.deepEqual([(await first).body.error, await second], ['node disconnected', NOT_YET]);
    await gone.left();
    // More than may wait in the line, all at once.
    const all = Array.from({ length: WAITING_MAX + 3 }, (_, i) => png(200 + i));
    assert.deepEqual(await Promise.all(all.map((b) => send(b))), all.map(() => NOT_YET));
    assert.equal((await send(Buffer.from('no image'))).status, 415, 'what can never go is told at once');
    const back = await w.node('idle', { ...TAKES, results: DONE });
    assert.deepEqual((await Promise.all(all.slice(0, WAITING_MAX + 1).map((b) => send(b)))).map((r) => r.status), all.slice(0, WAITING_MAX + 1).map(() => 200), 'the whole line is free');
    assert.equal(back.calls.length, WAITING_MAX + 1);
    back.close();
    await back.left();
    Object.assign(w.hub, { startedAt: Date.now() - 60_000 });
    assert.deepEqual(await send(png(300)), { status: 503, body: { error: 'node n1 is offline' } });
    assert.deepEqual(await counted(), [[3, 0]], 'the link that ended, what is no image, and the last');
  } finally { await w.done(); }
});

test('while they wait the hub holds each as its bytes alone, not as the request it came in too', async () => {
  const w = await world();
  try {
    v8.setFlagsFromString('--expose-gc');
    // What one collection finds is given back only as the next one begins.
    const gc = vm.runInNewContext('gc') as () => void, holds = () => { for (let i = 0; i < 3; i++) gc(); const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };
    let read = 0;
    w.server.on('request', (req) => { req.once('end', () => { read++; }); });
    const n = await w.node('idle', { ...TAKES, hold: ['session.picture'] }), { base, cookie } = await owner(w), COUNT = 5;
    // The sender's own part is one body for all, there before and after.
    const body = Buffer.from(JSON.stringify({ data: png(PICTURE_MAX).toString('base64') })), agent = new http.Agent(), [host, port] = base.split(':');
    read = 0;
    const before = holds();
    const sent = Array.from({ length: COUNT }, () => { const r = http.request({ host, port, agent, method: 'POST', path: '/api/sessions/s-n1/pictures', headers: { 'content-type': 'application/json', cookie, origin: `http://${base}` } }); r.on('error', () => undefined); r.end(body); return r; });
    await until('the hub to have read them all', () => read === COUNT && n.held.length === 1);
    let each = Infinity;
    await until('it to hold little more than their bytes', () => (each = (holds() - before) / COUNT) < 1.3 * PICTURE_MAX).catch(() => assert.fail(`it holds ${(each / 2 ** 20).toFixed(1)} MiB for each image of ${PICTURE_MAX >> 20}`));
    assert.ok(each > 0.9 * PICTURE_MAX, `${each}: what is measured is there`);
    for (const r of sent) r.destroy();
    agent.destroy();
  } finally { await w.done(); }
});
