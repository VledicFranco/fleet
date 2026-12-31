// What fails and is refused, over HTTP (O-4): every kind of answer that is an error counted once as what it was, nothing of the
// request kept but its route, and what is no answer of the API's left out.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import net, { type AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { COUNTED_NAMES, MARK_LATE_MS, type Counted, type CountedDay } from '@fleet/protocol';
import { Auth, loadSecrets } from '../auth/index.ts';
import { HttpError } from '../errors.ts';
import { Observe } from '../observe/index.ts';
import type { Feature } from './feature.ts';
import { hubFeatures, routerOf } from './features.ts';
import { observeRoutes } from './observe.ts';
import type { Router } from './router.ts';
import { createServer } from './server.ts';
import { arrived, owner, until, world } from './world.testkit.ts';

/** The API of a hub with these features (its own, unless a test has some), and the ways to call it: as the owner, the supervisor or nobody. */
async function api(t: TestContext, routes?: (r: Router) => void, told?: Feature['answered']) {
  const w = await world(), observe = new Observe(w.hub, { zone: () => 'UTC' });
  const own: Feature[] = [{ name: 'lab', routes, answered: told }, { name: 'observe', routes: (r) => observeRoutes(r, observe), answered: (a) => observe.answered(a) }];
  const features = routes ? own : hubFeatures(w.hub), counts = features.find((f) => f.name === 'observe')!, { cookie } = await owner(w);
  counts.start?.();
  const { secrets } = loadSecrets(w.dir, { FLEET_NODE_TOKEN: 'node-token' }), supervisor = { authorization: `Bearer ${secrets.apiToken}` };
  // Every vault token is some session's.
  const grants = { check: () => ({ ok: true as const, sessionId: 's1', nodeId: 'n1', names: [], by: 'human' as const }) };
  const server = createServer({ hub: w.hub, auth: new Auth(secrets), webDir: w.dir, features, grants: routes ? grants : null });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => { await counts.close?.(); server.closeAllConnections(); await new Promise((r) => server.close(r)); await w.done(); });
  const port = (server.address() as AddressInfo).port, base = `127.0.0.1:${port}`, as = { human: { cookie }, supervisor, nobody: {} };
  const call = async (who: keyof typeof as, method: string, path: string, body?: string, more: Record<string, string> = {}) => {
    const r = await fetch(`http://${base}${path}`, { method, headers: { ...as[who], ...more, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body });
    return { status: r.status, text: await r.text() };
  };
  /** Asks for `path` as the supervisor and hangs up once what came holds `got` ('': a moment after asking). */
  const hangUp = (path: string, got: string) => new Promise<void>((resolve) => {
    let came = '';
    const s = net.connect(port, '127.0.0.1', () => { s.write(`GET ${path} HTTP/1.1\r\nhost: ${base}\r\nauthorization: ${supervisor.authorization}\r\n\r\n`); if (!got) setTimeout(() => s.destroy(), 100); });
    s.on('data', (d) => { came += String(d); if (came.includes(got)) s.destroy(); });
    s.on('error', () => undefined);
    s.on('close', () => resolve());
  });
  const counted = async (who: 'human' | 'supervisor' = 'human', asks = '') => JSON.parse((await call(who, 'GET', `/api/observe${asks}`)).text) as Counted;
  /** Each call counted today, as one line. */
  const lines = async () => (await counted()).days.flatMap((d) => d.calls.map((c) => `${c.feature} | ${c.route} | ${c.caller} | ${c.refused} ${c.failed}`)).sort();
  /** What is in the hub's file of it, once it is written. */
  const kept = () => { counts.standby!(false); return [...w.db.state('observe.days', (v) => v as CountedDay).all().values()]; };
  /** What the owner's page sends its session with a mark: it, or a browser by itself, sends the same again until it has an answer. `hangsUp`: leaves before that. */
  const marked = async (what: 'prompt' | 'answer', mark: string, more: object = {}, hangsUp?: AbortSignal) => {
    const body = JSON.stringify({ ...(what === 'prompt' ? { words: 'build it' } : { choice: 1 }), mark, ...more });
    return (await fetch(`http://${base}/api/sessions/s-n1/${what}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body, signal: hangsUp })).status;
  };
  return { w, base, call, hangUp, counted, lines, kept, marked };
}
/** A message, or an answer, of the owner's that was refused so often, and failed so often. */
const line = (what: 'prompt' | 'answer', refused: number, failed = 0) => `sessions | POST /api/sessions/:id/${what} | human | ${refused} ${failed}`;

test('O-4 AC-1: a call answered with an error counts under its day, its feature, its route and who called, as refused or as failed', async (t) => {
  const { w, call, counted, lines } = await api(t);
  assert.deepEqual((await counted()).days, [], 'what went well does not count, nor does reading the counts');
  const answered = async (status: number, ...of: Parameters<typeof call>) => assert.equal((await call(...of)).status, status, of.join(' '));
  await answered(403, 'supervisor', 'GET', '/api/measure');
  await answered(404, 'supervisor', 'GET', '/api/sessions/no-such-one/screen');
  await answered(404, 'human', 'GET', '/api/sessions/no-such-one/screen');
  await answered(401, 'nobody', 'GET', '/api/fleet');
  await answered(404, 'human', 'GET', '/api/no/such/address');
  await answered(400, 'human', 'POST', '/api/measure', '{ not json');
  await answered(503, 'supervisor', 'GET', '/api/memory/search?q=x');
  await answered(503, 'nobody', 'GET', '/api/vault/session/KEY');
  await answered(503, 'supervisor', 'POST', '/api/webhooks/ci', '{}');
  await answered(403, 'human', 'POST', '/api/login', '{}', { origin: 'http://elsewhere.example' });
  t.mock.method(console, 'error', () => {});
  t.mock.method(w.hub.db, 'auditEvents', () => { throw new Error('a bug'); });
  await answered(500, 'human', 'GET', '/api/audit');
  assert.deepEqual(await lines(), [
    'fleet | GET /api/audit | human | 0 1',
    'fleet | GET /api/fleet | nobody | 1 0',
    'measure | GET /api/measure | supervisor | 1 0',
    'measure | POST /api/measure | human | 1 0',
    'memory | GET /api/memory/search | supervisor | 1 0',
    'none | POST /api/login | human | 1 0',
    'none | none | human | 1 0',
    'outside events | POST /api/webhooks/:origin | nobody | 1 0',
    'sessions | GET /api/sessions/:id/screen | human | 1 0',
    'sessions | GET /api/sessions/:id/screen | supervisor | 1 0',
    'vault | GET /api/vault/session/:name | nobody | 1 0',
  ]);
});

test('O-4 AC-1: a page that asks again and again fills no list, and what is no call of the API\'s is not in it', async (t) => {
  const { base, call, lines } = await api(t);
  for (let i = 0; i < 40; i++) await call('human', 'GET', `/api/sessions/s${i}/screen?tries=${i}`);
  assert.equal((await call('human', 'GET', '/no-such-page.js')).status, 404);
  for (const path of ['/ws', '/ws/node', '/elsewhere']) {
    const refused = await new Promise<number | undefined>((resolve) => { const ws = new WebSocket(`ws://${base}${path}`); ws.on('unexpected-response', (_q, r) => { resolve(r.statusCode); ws.terminate(); }); ws.on('error', () => undefined); });
    assert.ok(refused === 401 || refused === 404, `${path}: ${refused}`);
  }
  assert.deepEqual(await lines(), ['sessions | GET /api/sessions/:id/screen | human | 40 0']);
});

test('O-4 AC-2 AC-3: what a computer tells of over its link counts: a tool call of her session\'s that ended, not its start, nor a worker\'s, and what failed there', async (t) => {
  const { w, counted } = await api(t), n = await w.node('busy'), at = new Date().toISOString();
  const tells = (kind: string, tool = 'mcp__fleet__fleet_keys') => n.send({ t: 'event', event: { kind, at, sessionId: 's-n1', data: { tool } } });
  tells('hook.PostToolUse', 'Edit');
  n.session('busy', { role: 'supervisor' });
  for (const kind of ['hook.PreToolUse', 'hook.PostToolUse', 'hook.PreToolUse', 'hook.PostToolUseFailure', 'session.start.failed', 'session.start.failed', 'hook.do-what-i-say.failed']) tells(kind);
  await n.heard();
  const { calls, failures, tools } = (await counted()).days[0];
  assert.deepEqual({ calls, failures, tools }, { calls: [], failures: [{ kind: 'session.start.failed', times: 2 }, { kind: 'other', times: 1 }], tools: [{ tool: 'mcp__fleet__fleet_keys', done: 1, failed: 1 }] });
});

test('O-4 AC-5: the owner and the supervisor read as many days as they ask for, up to ninety, and nobody else any', async (t) => {
  const { call, counted } = await api(t);
  await call('human', 'GET', '/api/no/such/address');
  for (const who of ['human', 'supervisor'] as const) for (const asks of ['', '?days=1', '?days=90', '?until=2999-01-01']) assert.deepEqual((await counted(who, asks)).days.map((d) => d.calls.length), [1], `${who} ${asks}`);
  const { today } = await counted();
  assert.deepEqual((await counted('human', '?until=2020-02-29')).days, [], 'before anything was counted');
  assert.equal(today, new Date().toISOString().slice(0, 10), 'in UTC while no page said where the owner is');
  for (const asks of ['days=0', 'days=91', 'days=1.5', 'days=all', 'days=', 'until=today', 'until=2026-02-30', 'until=2026-13-01', 'until=']) assert.equal((await call('human', 'GET', `/api/observe?${asks}`)).status, 400, asks);
  assert.equal((await call('nobody', 'GET', '/api/observe')).status, 401);
});

test('O-4: what the routes of the standing rules, of a start again and of her notes refuse counts under their own names, as refused and never as failed', async (t) => {
  const w = await world(undefined, null, undefined, {}, { cards: {}, digest: true });
  t.after(() => w.done());
  const { base, cookie } = await owner(w), her = { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` }, me = { cookie, origin: `http://${base}` };
  const refused = async (status: number, as: Record<string, string>, method: string, path: string, body: object = {}) => {
    const r = await fetch(`http://${base}${path}`, { method, headers: { 'content-type': 'application/json', ...as }, body: JSON.stringify(body) });
    assert.equal(r.status, status, `${method} ${path}: ${await r.text()}`);
  };
  await refused(403, her, 'POST', '/api/cards/c1/rule', { grant: true });
  await refused(409, me, 'POST', '/api/cards/c1/rule', { grant: true, words: 'any', mark: 'm1' });
  await refused(404, her, 'POST', '/api/rules/c1/take-back');
  await refused(404, me, 'POST', '/api/sessions/s1/start-again');
  const note = { subject: 'oven', text: 'It is warm by ten' };
  await refused(400, her, 'POST', '/api/memory/facts', { ...note, source: 'https://example.com/?api_key=abcdef0123456789' });
  await refused(404, her, 'POST', '/api/memory/facts', { ...note, source: 'session:none' });
  await refused(404, her, 'POST', '/api/memory/facts', { ...note, source: 'workstream:7' });
  await refused(403, her, 'POST', '/api/memory/facts', { ...note, general: true });
  await refused(403, her, 'PUT', '/api/memory/facts/1/general', { general: true });
  await refused(404, me, 'PUT', '/api/memory/facts/1/general', { general: true });
  const { days } = await (await fetch(`http://${base}/api/observe`, { headers: me })).json() as Counted;
  assert.deepEqual(days.flatMap((d) => d.calls.map((c) => `${c.feature} | ${c.route} | ${c.caller} | ${c.refused} ${c.failed}`)).sort(), [
    'memory | POST /api/memory/facts | supervisor | 4 0',
    'memory | PUT /api/memory/facts/:id/general | human | 1 0',
    'memory | PUT /api/memory/facts/:id/general | supervisor | 1 0',
    'sessions | POST /api/sessions/:id/start-again | human | 1 0',
    'standing rules | POST /api/cards/:id/rule | human | 1 0',
    'standing rules | POST /api/cards/:id/rule | supervisor | 1 0',
    'standing rules | POST /api/rules/:id/take-back | supervisor | 1 0',
  ]);
});

test('O-4 AC-6: of a call that failed nothing is kept but its day, feature, route and caller: no id, address, header, word of its body or of its answer', async (t) => {
  const { w, call, counted, kept } = await api(t), WORD = 'zqxplantedzqx';
  t.mock.method(console, 'error', () => {});
  t.mock.method(w.hub.db, 'auditEvents', () => { throw new Error(`${WORD} is why`); });
  assert.ok((await call('human', 'GET', '/api/audit')).text.includes(WORD));
  await call('human', 'POST', `/api/sessions/${WORD}/prompt?q=${WORD}`, JSON.stringify({ text: WORD }), { 'x-more': WORD });
  await call('human', 'GET', `/api/${WORD}`);
  await call('nobody', 'POST', `/api/webhooks/${WORD}`, WORD, { authorization: `Bearer ${WORD}` });
  const answered = (await counted()).days[0], [written] = kept();
  assert.equal(answered.calls.length, 4);
  assert.deepEqual({ ...answered, computers: [], keys: [] }, { ...written, day: answered.day }, 'as it is answered, so it is kept; how the computers held up is another answer (O-19)');
  for (const c of written.calls) assert.deepEqual(Object.keys(c).sort(), ['caller', 'failed', 'feature', 'refused', 'route']);
  assert.equal(JSON.stringify(answered).includes(WORD), false);
});

test('O-4 AC-1: an answer the caller hung up on counts as what it had begun to be; one that never began was no answer', async (t) => {
  let left = 0;
  const { hangUp, call, lines } = await api(t, (r) => {
    r.route('GET', '/api/lab/:id/bad', (c) => { c.res.writeHead(502); c.res.write('begun'); return new Promise(() => { c.res.on('close', () => { left++; }); }); });
    r.route('GET', '/api/lab/:id/good', (c) => { c.res.writeHead(200); c.res.write('begun'); return new Promise(() => { c.res.on('close', () => { left++; }); }); });
    // Its status is set before the answer is (api/sessions.ts does so).
    r.route('GET', '/api/lab/:id/slow', (c) => new Promise((_, gone) => { c.res.statusCode = 409; c.res.on('close', () => { left++; gone(new HttpError(504, 'too late')); }); }));
  });
  await hangUp('/api/lab/1/bad', 'begun');
  await hangUp('/api/lab/2/good', 'begun');
  await hangUp('/api/lab/3/slow', '');
  await until('the server to see all three gone', () => left === 3);
  await call('supervisor', 'GET', '/api/lab/4/none');
  assert.deepEqual(await lines(), ['lab | GET /api/lab/:id/bad | supervisor | 0 1', 'none | none | supervisor | 1 0']);
});

test('O-4: a feature that throws as it is told of an answer is one line in the log: the hub goes on, the caller has their answer and the features after it are told', async (t) => {
  const log: string[] = [];
  t.mock.method(console, 'error', (...said: unknown[]) => { log.push(said.join(' ')); });
  const { call, lines } = await api(t, () => {}, () => { throw new Error('a bug'); });
  assert.deepEqual(await call('human', 'GET', '/api/lab'), { status: 404, text: '{"error":"not found"}' });
  assert.deepEqual(await lines(), ['none | none | human | 1 0']);
  assert.deepEqual(log, ['[fleet-hub] lab could not take that a call was answered with 404: a bug']);
});

test('O-4 AC-1: a session\'s vault token counts as the system, and a signature as nobody', async (t) => {
  const { call, lines } = await api(t, (r) => {
    r.route('GET', '/api/lab/secret', () => { throw new HttpError(404, 'no such secret'); }, false, 'vault-session');
    r.route('GET', '/api/lab/signed', () => { throw new HttpError(501, 'not here'); }, false, 'signature');
  });
  assert.deepEqual([(await call('nobody', 'GET', '/api/lab/secret')).status, (await call('human', 'GET', '/api/lab/signed')).status], [404, 501]);
  assert.deepEqual(await lines(), ['lab | GET /api/lab/secret | system | 1 0', 'lab | GET /api/lab/signed | nobody | 0 1']);
});

test('O-4: every feature and route the hub has is named in a form that counts under its own name', async (t) => {
  const w = await world();
  t.after(() => w.done());
  const features = hubFeatures(w.hub);
  assert.deepEqual(features.map((f) => f.name).filter((name) => !COUNTED_NAMES.feature.test(name)), []);
  assert.deepEqual(routerOf(features).list().map((r) => r.route).filter((route) => !COUNTED_NAMES.route.test(route)), []);
});

test('O-4 AC-7: the hub\'s own list runs the counts through its life: they are written as it stands by, and what it answers after that as it closes', async (t) => {
  const w = await world();
  t.after(() => w.done());
  const observe = hubFeatures(w.hub).find((f) => f.name === 'observe')!;
  const kept = () => [...w.db.state('observe.days', (v) => v as { calls: Array<{ refused: number }>; failures: Array<{ times: number }> }).all().values()].map((d) => [d.calls[0]?.refused ?? 0, d.failures[0]?.times ?? 0]);
  observe.start!();
  observe.answered!({ status: 503 });
  w.hub.event({ kind: 'release.failed', actor: 'system', data: {} });
  assert.deepEqual(kept(), []);
  observe.standby!(false);
  assert.deepEqual(kept(), [[1, 1]]);
  observe.answered!({ status: 503 });
  observe.stop!();
  assert.deepEqual(kept(), [[2, 1]]);
  observe.answered!({ status: 503 });
  await observe.close!();
  assert.deepEqual(kept(), [[3, 1]]);
});

test('O-4 AC-1 AC-4: a message whose computer goes away over it, sent again and again until that is back, is no fault and sets off no warning: it counts once, as it ends; a fault of that route counts', async (t) => {
  const { w, lines, kept, marked } = await api(t), n = await w.node('idle', { hold: ['session.marked'] });
  const warned = () => { kept(); return w.db.recentEvents().filter((e) => e.kind === 'observe.errors').map((e) => e.data.feature); };
  const first = marked('prompt', 'm1');
  await arrived(n, 'session.marked');
  n.close();
  const told = [await first];
  await n.left();
  for (let i = 0; i < 12; i++) told.push(await marked('prompt', 'm1'), await marked('prompt', 'm2'));
  assert.deepEqual(told, [503, ...Array(24).fill(504)], 'what became of the one is not known, and the other waits for its computer, as the hub has just started');
  assert.deepEqual([await lines(), warned()], [[], []]);
  await w.node('idle', { results: { 'session.marked': { refused: 'It asks for a permission: answer that first' } } });
  assert.deepEqual([await marked('prompt', 'm1'), await marked('prompt', 'm2'), await lines()], [409, 409, [line('prompt', 2)]]);
  t.mock.method(console, 'error', () => {});
  t.mock.method(w.hub, 'audit', () => { throw new Error('a bug'); });
  for (let i = 0; i < 10; i++) assert.equal(await marked('prompt', 'm3'), 500);
  assert.deepEqual([await lines(), warned()], [[line('prompt', 2, 10)], ['sessions']]);
});

test('O-4 AC-1: what is told again from its mark counts no second time, a message or an answer: also where whoever sent it first had hung up by then, or the hub before this one had it', async (t) => {
  const { w, lines, marked } = await api(t), no = 'It asks for nothing', n = await w.node('idle', { hold: ['session.marked', 'session.answer'] });
  const answers = (says: object) => n.send({ t: 'rpc.result', id: n.held.at(-1)!.id, ...says });
  const refuses = { prompt: { ok: true, result: { refused: no } }, answer: { ok: false, error: no } };
  for (const [i, what] of (['prompt', 'answer'] as const).entries()) {
    const before = await lines(), leaves = new AbortController(), first = marked(what, 'm1', {}, leaves.signal);
    await until('the node to have it', () => n.held.length > i);
    leaves.abort();
    await assert.rejects(first);
    assert.deepEqual(await lines(), before, 'nobody knows yet how it ends');
    const again = marked(what, 'm1');
    answers(refuses[what]);
    assert.deepEqual([await again, await marked(what, 'm1'), await marked(what, 'm1')], [409, 409, 409]);
  }
  assert.deepEqual(await lines(), [line('answer', 1), line('prompt', 1)]);
  // Too late as it first comes: that is its end, and is told again too.
  for (let i = 0; i < 2; i++) assert.equal(await marked('prompt', 'm2', { age: MARK_LATE_MS }), 409);
  assert.deepEqual(await lines(), [line('answer', 1), line('prompt', 2)]);
  // The hub before this one hears of it and writes it down, and so counted it, while this one asks its computer.
  const marks = w.db.state('prompts.marks', (v) => v as object), theirs = { session: 's-n1', at: Date.now() };
  marks.set('m3', theirs);
  const asks = marked('prompt', 'm3');
  await until('the question', () => n.held.length > 2);
  marks.set('m3', { ...theirs, became: { status: 409, body: { error: no, mark: 'm3' } } });
  answers(refuses.prompt);
  assert.deepEqual([await asks, await lines()], [409, [line('answer', 1), line('prompt', 2)]]);
});

test('O-4 AC-1: an answer told again counts where the telling itself goes wrong, its session gone by now or a bug of the hub\'s, and never for the first one\'s refusal', async (t) => {
  const { w, call, lines } = await api(t), n = await w.node('idle', { accounts: ['a1', 'a2', 'a3'].map((id) => ({ id, status: 'ready' })) });
  const move = async (mark: string) => (await call('human', 'POST', '/api/sessions/s-n1/handoff', JSON.stringify({ mark }))).status;
  const counts = (refused: number, failed: number) => [`sessions | POST /api/sessions/:id/handoff | human | ${refused} ${failed}`];
  n.session('limited', { autoRotate: false });
  await n.heard();
  assert.deepEqual([await move('m1'), await move('m1'), await lines()], [200, 200, []]);
  t.mock.method(console, 'error', () => {});
  // The disk fails between two reads: that its mark came is read, what became of it is not.
  const state = w.db.state.bind(w.db), broken = t.mock.method(w.db, 'state', (...of: Parameters<typeof state>) => {
    const whole = state(...of);
    return of[0] === 'answers.marks' ? Object.assign(state(...of), { update: whole.update.bind(whole), get: () => { throw new Error('disk I/O error'); } }) : whole;
  });
  assert.deepEqual([await move('m1'), await move('m1'), await lines()], [500, 500, counts(0, 2)]);
  broken.mock.restore();
  w.hub.sessions.delete('s-n1');
  assert.deepEqual([await move('m1'), await lines()], [404, counts(1, 2)]);
  assert.deepEqual([await move('m2'), await move('m2'), await lines()], [404, 404, counts(2, 2)], 'refused as it first came: that is told again, and counts once');
});
