// The measure on a real hub (docs/spec.md «The measure»): who may report and read it, time counted once, a card per
// question and not per restart, and weeks without data left out. The watch's timer is an hour away: a test looks by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { WebSocket } from 'ws';
import { MeasureBook, MeasureWatch, WEEKS_KEPT } from '../measure/index.ts';
import { DRIVE_ALL, weekOf } from '../rules/index.ts';
import { Auth, loadSecrets } from '../auth/index.ts';
import { owner, sleep, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;
const call = async (w: World, method: string, path: string, body?: unknown, headers?: Record<string, string>) => {
  const { base, cookie } = await owner(w);
  const res = await fetch(`http://${base}${path}`, { method, headers: { ...(headers ?? { cookie }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() as { thisWeek: string; weeks: Array<{ week: string; since: string; seconds: number; cards: number; acts: number }> } };
};
/** A watch on `w` with a clock moved by hand. */
const watching = (w: World) => {
  const clock = { t: Date.now() };
  const m = new MeasureWatch(w.hub, { tickMs: 3_600_000, now: () => clock.t });
  m.start();
  const week = () => m.book.weeks()[0] ?? { cards: 0, acts: 0 };
  return { m, week, cards: () => week().cards, later: (ms: number) => { clock.t += ms; m.look(); } };
};
/** Claude Code asks for a permission: the hook's event, then the session's new state, as a computer sends them. */
const request = (n: Awaited<ReturnType<World['node']>>, summary: string, sessionId = 's-n1') => {
  n.send({ t: 'event', event: { at: new Date().toISOString(), nodeId: 'n1', sessionId, accountId: null, kind: 'hook.PermissionRequest', actor: 'system', data: { tool: 'Bash', input: summary } } });
  n.session('awaiting-permission', asks(summary));
};
const asks = (summary: string): Partial<SessionInfo> => ({ pendingPermission: { tool: 'Bash', summary } });

test('the routes: the owner\'s only, time counted once, nothing before the hub counted', async () => {
  const w = await world();
  try {
    assert.deepEqual((await call(w, 'GET', '/api/measure')).body, { thisWeek: weekOf(Date.now()), weeks: [] }, 'no data is not a zero');
    const supervisor = { authorization: `Bearer ${new Auth(loadSecrets(w.dir, {}).secrets).apiTokenForSupervisor()}` };
    assert.equal((await call(w, 'POST', '/api/measure/looked', { seconds: 30 }, supervisor)).status, 403);
    assert.equal((await call(w, 'GET', '/api/measure', undefined, supervisor)).status, 403);
    assert.equal((await call(w, 'POST', '/api/measure/looked', { seconds: 30 }, {})).status, 401);
    for (const seconds of [0, -5, '30', null, undefined]) assert.equal((await call(w, 'POST', '/api/measure/looked', { seconds })).status, 400);
    assert.equal((await call(w, 'POST', '/api/measure/looked', { seconds: 30 })).status, 200);
    assert.equal((await call(w, 'POST', '/api/measure/looked', { seconds: 30 })).status, 200); // a second tab, just after
    const got = (await call(w, 'GET', '/api/measure')).body.weeks;
    assert.equal(got.length, 1);
    assert.ok(got[0].seconds >= 30 && got[0].seconds <= 32, `about 30 s, not 60: ${got[0].seconds}`);
    assert.equal(w.db.auditEvents().length, 0, 'a report is not an act');
  } finally { await w.done(); }
});

test('a card counts when it waited for the owner, once, also across a restart of the hub', async () => {
  const w = await world();
  const n = await w.node('busy');
  await sleep(50);
  const c = watching(w);
  request(n, 'rm notes.txt');
  await sleep(50);
  c.later(29_000);
  assert.equal(c.cards(), 0, 'not yet');
  c.later(2_000);
  c.later(60_000);
  assert.equal(c.cards(), 1);
  const kept = JSON.stringify([...w.db.state('measure.cards', (v) => v).all()]);
  assert.ok(!kept.includes('rm notes.txt') && !kept.includes('s-n1'), 'what was asked is not written down');
  c.m.stop();
  await w.done(true);

  const r = await world(w.dir);
  try {
    const again = watching(r);
    again.later(60_000);
    const back = await r.node('busy');
    request(back, 'rm notes.txt'); // the one before ended while the hub was down
    await sleep(50);
    again.later(31_000);
    assert.equal(again.cards(), 2);
    again.m.stop();
  } finally { await r.done(true); }

  const same = await world(w.dir);
  try {
    const third = watching(same);
    request(await same.node('awaiting-permission'), 'ls'); // asked while the hub was down: its event waited on the computer
    await sleep(50);
    third.later(31_000);
    assert.equal(third.cards(), 3);
    third.m.stop();
  } finally { await same.done(true); }

  const last = await world(w.dir);
  try {
    const fourth = watching(last);
    await last.node('awaiting-permission');
    await sleep(50);
    fourth.later(31_000);
    assert.equal(fourth.cards(), 3, 'still open when the hub restarted: not asked twice');
    fourth.m.stop();
  } finally { await last.done(); }
});

test('one settled without the owner is no card; one the owner answers at once is', async () => {
  const w = await world();
  try {
    const n = await w.node('busy');
    await sleep(50);
    const c = watching(w);
    const ask = async (what: string) => { request(n, what); await sleep(50); };
    const go = async () => { n.session('busy'); await sleep(50); };
    await ask('ls');
    w.hub.audit('supervisor', 'answer', { sessionId: 's-n1' }, { choice: 1 });
    await go();
    c.later(60_000);
    assert.equal(c.cards(), 0, 'Lysica answered it');

    await ask('ls');
    assert.equal((await call(w, 'POST', '/api/sessions/s-n1/answer', { choice: 1 })).status, 200);
    await go();
    c.later(60_000);
    assert.deepEqual([c.cards(), c.week().acts], [1, 0]);

    await ask('ls');
    assert.equal((await call(w, 'POST', '/api/sessions/s-n1/keys', { keys: ['1'] })).status, 200);
    await go();
    c.later(60_000);
    assert.equal(c.cards(), 2);

    // Typed into its terminal on the page, the way a browser sends it.
    await ask('ls');
    const { base, cookie } = await owner(w);
    const ws = new WebSocket(`ws://${base}/ws`, { headers: { cookie } });
    await new Promise((r) => ws.on('open', r));
    ws.send(JSON.stringify({ t: 'input', sessionId: 's-n1', data: '1' }));
    await sleep(50);
    ws.close();
    await go();
    assert.equal(c.cards(), 3);

    // A trust is recorded after the node did it: the question is over by then.
    n.session('gate', { gate: 'trust' });
    await sleep(50);
    await go();
    assert.equal(c.cards(), 3);
    w.hub.audit('human', 'trust', { sessionId: 's-n1' });
    assert.equal(c.cards(), 4);
    c.m.stop();
  } finally { await w.done(); }
});

test('the owner being about is no answer: a limit a rotation ends, a folder Fleet trusts, a link that drops, a limit worded twice', async () => {
  const w = await world();
  try {
    const n = await w.node('idle');
    await sleep(50);
    const c = watching(w);
    const now = async (st: SessionInfo['state'], extra: Partial<SessionInfo> = {}) => { n.session(st, extra); await sleep(50); };
    const limit = (message: string): Partial<SessionInfo> => ({ limitHit: { at: new Date().toISOString(), message } });

    assert.equal((await call(w, 'POST', '/api/sessions/s-n1/prompt', { text: 'go on' })).status, 200);
    await now('limited', limit('5-hour limit reached'));
    w.hub.markHuman('s-n1');
    await now('busy');
    assert.equal(c.cards(), 0, 'the rotation moved it');

    w.hub.activate(); // a release: every session counts as the owner's for a while
    await now('gate', { gate: 'trust' });
    await now('idle');
    assert.equal(c.cards(), 0, 'the keeper let her in');

    await now('limited', limit('5-hour limit reached'));
    c.later(31_000);
    for (const m of ['limit reached', '5-hour limit reached']) { w.hub.markHuman('s-n1'); await now('limited', limit(m)); c.later(31_000); }
    assert.equal(c.cards(), 1, 'one limit, whatever the words');

    request(n, 'ls'); await sleep(50);
    assert.equal((await call(w, 'POST', '/api/sessions/s-n1/keys', { keys: ['up'] })).status, 200);
    w.hub.bus.emit('typed', 's-n1', '\x1b[I'); // the terminal says it has the focus
    n.close();
    await sleep(100);
    c.later(31_000);
    assert.equal(c.cards(), 1, 'its computer went away, the question did not end');
    c.m.stop();
  } finally { await w.done(); }
});

test('one answer of the owner is one card: not the question Lysica had just answered', async () => {
  const w = await world();
  try {
    const n = await w.node('busy');
    await sleep(50);
    const c = watching(w);
    const now = async (st: SessionInfo['state'], extra: Partial<SessionInfo> = {}) => { n.session(st, extra); await sleep(50); };
    request(n, 'ls'); await sleep(50);
    w.hub.audit('supervisor', 'answer', { sessionId: 's-n1' }, { choice: 1 });
    await now('busy');
    c.later(3_000);
    request(n, 'rm notes.txt'); await sleep(50);
    assert.equal((await call(w, 'POST', '/api/sessions/s-n1/answer', { choice: 1 })).status, 200);
    await now('busy');
    c.later(60_000);
    assert.equal(c.cards(), 1);
    c.m.stop();
  } finally { await w.done(); }
});

test('a command that runs for long keeps its question on record: it was settled when it was answered, by whoever did', async () => {
  const w = await world();
  const supervisor = { authorization: `Bearer ${new Auth(loadSecrets(w.dir, {}).secrets).apiTokenForSupervisor()}` };
  const n = await w.node('busy');
  await sleep(50);
  w.db.setSetting(DRIVE_ALL, 'true');
  const c = watching(w);
  const ask = async (what: string) => { n.session('busy'); await sleep(50); c.later(1_000); request(n, what); await sleep(50); c.later(3_000); };
  await ask('npm test');
  assert.equal((await call(w, 'POST', '/api/sessions/s-n1/answer', { choice: 1 }, supervisor)).status, 200);
  c.later(300_000);
  await ask('npm run build');
  assert.equal((await call(w, 'POST', '/api/sessions/s-n1/keys', { keys: ['1'] }, supervisor)).status, 200);
  await call(w, 'POST', '/api/sessions/s-n1/keys', { keys: ['esc'] }); // the owner stops the work: no answer
  c.later(300_000);
  assert.deepEqual([c.cards(), c.week().acts], [0, 1], 'Lysica answered both');

  await sleep(250); // past this hub's typing window
  await ask('npm run e2e');
  assert.equal((await call(w, 'POST', '/api/sessions/s-n1/answer', { choice: 9 }, supervisor)).status, 200);
  assert.equal((await call(w, 'POST', '/api/sessions/s-n1/answer', { choice: 1 })).status, 200);
  assert.equal(c.cards(), 1, 'hers did not take: the owner answered');
  await ask('npm run verify');
  await call(w, 'POST', '/api/sessions/s-n1/keys', { keys: ['down', 'enter'] });
  assert.equal(c.cards(), 2, 'typed, and the command runs on');
  c.later(300_000);
  assert.equal(c.cards(), 2);

  await sleep(250);
  await ask('npm ci');
  assert.equal((await call(w, 'POST', '/api/sessions/s-n1/answer', { choice: 1 }, supervisor)).status, 200);
  c.m.stop();
  await w.done(true);
  const next = await world(w.dir);
  try {
    const again = watching(next);
    // Its first report is the question itself, as a real computer's is.
    const back = await next.node('awaiting-permission', { session: asks('npm ci') });
    await sleep(50);
    again.later(60_000);
    assert.equal(again.cards(), 2, 'a restart of the hub meanwhile does not forget who answered');
    back.close();
    again.m.stop();
  } finally { await next.done(); }
});

test('a question that flickers is one: a subagent finishing a tool takes it off the record for a moment', async () => {
  const w = await world();
  try {
    const n = await w.node('busy');
    await sleep(50);
    w.db.setSetting(DRIVE_ALL, 'true');
    const c = watching(w);
    const supervisor = { authorization: `Bearer ${new Auth(loadSecrets(w.dir, {}).secrets).apiTokenForSupervisor()}` };
    const answer = (headers?: Record<string, string>) => call(w, 'POST', '/api/sessions/s-n1/answer', { choice: 1 }, headers);
    const keys = (k: string, headers?: Record<string, string>) => call(w, 'POST', '/api/sessions/s-n1/keys', { keys: [k] }, headers);
    const ask = async (what: string) => { n.session('busy'); await sleep(50); c.later(1_000); request(n, what); await sleep(50); };
    const flicker = async () => { n.session('busy'); await sleep(50); c.later(1_000); n.session('awaiting-permission', asks('Do you want to proceed?')); await sleep(50); };
    await ask('npm run build');
    for (let i = 0; i < 4; i++) { c.later(60_000); await flicker(); }
    await answer();
    c.later(60_000);
    assert.equal(c.cards(), 1, 'counted, and gone and back four times');
    await sleep(250); // past this hub's typing window

    await ask('npm ci');
    for (let i = 0; i < 4; i++) { c.later(10_000); await flicker(); }
    c.later(1_000);
    assert.equal((await answer(supervisor)).status, 200);
    assert.equal(c.cards(), 2, 'it waited for the owner, with the flickers');

    await ask('ls');
    assert.equal((await keys('down', supervisor)).status, 200);
    c.later(31_000);
    assert.equal(c.cards(), 3, 'moving the highlight answers nothing');
    await answer();
    await sleep(250);
    await ask('npm publish');
    assert.equal((await call(w, 'POST', '/api/sessions/s-n1/keys', { keys: ['3', 'use pnpm instead', 'enter'] }, supervisor)).status, 200);
    c.later(60_000);
    assert.equal(c.cards(), 3, 'refused with words');

    // Two alike, the second asked before the hub heard that the first was over.
    await ask('edit a.ts');
    await answer();
    request(n, 'edit a.ts'); await sleep(50);
    await answer();
    assert.equal(c.cards(), 5);
    c.m.stop();
  } finally { await w.done(); }
});

test('several permissions at once are a card each, whoever answers the others', async () => {
  const w = await world();
  try {
    const n = await w.node('busy');
    await sleep(50);
    w.db.setSetting(DRIVE_ALL, 'true');
    const c = watching(w);
    const supervisor = { authorization: `Bearer ${new Auth(loadSecrets(w.dir, {}).secrets).apiTokenForSupervisor()}` };
    const answer = async (headers?: Record<string, string>) => assert.equal((await call(w, 'POST', '/api/sessions/s-n1/answer', { choice: 1 }, headers)).status, 200);
    const three = async () => { for (const what of ['a', 'b', 'c']) request(n, what); await sleep(50); };
    /** The answered command ends: the next dialog is read off the screen. */
    const shown = async () => { n.session('busy'); await sleep(50); n.session('awaiting-permission', asks('Do you want to proceed?')); await sleep(50); };
    const over = async () => { n.session('busy'); await sleep(50); c.later(1_000); c.later(4_000); };

    for (const wait of [5_000, 40_000]) {
      const before = c.cards();
      await three();
      for (let i = 0; i < 3; i++) { c.later(wait); await answer(); if (i < 2) await shown(); }
      await over();
      assert.equal(c.cards() - before, 3, `each answered after ${wait} ms`);
    }

    await sleep(250); // past this hub's typing window
    const before = c.cards();
    await three();
    await answer(supervisor); await shown();
    await answer(supervisor); // and the first's command runs on
    c.later(300_000);
    assert.equal(c.cards() - before, 1, 'Lysica answered two, the third waits for the owner');
    await call(w, 'POST', '/api/sessions/s-n1/keys', { keys: ['1'] });
    await over();
    assert.equal(c.cards() - before, 1);

    // The link drops while the question is off the record for a moment: the same one when it is back.
    request(n, 'd'); await sleep(50);
    c.later(31_000);
    n.session('busy'); await sleep(50);
    n.close(); await sleep(100);
    c.later(10_000);
    const back = await w.node('awaiting-permission');
    await sleep(50);
    c.later(31_000);
    assert.equal(c.cards() - before, 2);
    back.close();
    c.m.stop();
  } finally { await w.done(); }
});

test('an act counts when its computer did it, not when it refused or was away', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { accounts: [{ id: 'a2', status: 'ready' }, { id: 'a3', status: 'ready' }], refuse: { 'session.kill': 'no', 'session.answer': 'no', 'session.interrupt': 'no', 'session.handoff': 'no' } });
    await sleep(50);
    const c = watching(w);
    const supervisor = { authorization: `Bearer ${new Auth(loadSecrets(w.dir, {}).secrets).apiTokenForSupervisor()}` };
    w.db.setSetting(DRIVE_ALL, 'true');
    const tries = async () => [
      (await call(w, 'POST', '/api/sessions/s-n1/interrupt', {}, supervisor)).status,
      (await call(w, 'POST', '/api/sessions/s-n1/answer', { choice: 1 }, supervisor)).status,
      (await call(w, 'POST', '/api/sessions/s-n1/handoff', { accountId: 'a3' }, supervisor)).status,
      (await call(w, 'DELETE', '/api/sessions/s-n1', undefined, supervisor)).status,
    ];
    assert.ok((await tries()).every((s) => s >= 400), 'the node refuses');
    assert.equal(n.calls.length, 4, 'and was asked each time');
    n.close();
    await sleep(100);
    assert.ok((await tries()).every((s) => s >= 400), 'the node is away');
    assert.equal(c.week().acts, 0);

    await w.node('idle', { accounts: [{ id: 'a2', status: 'ready' }, { id: 'a3', status: 'ready' }] });
    await sleep(50);
    assert.deepEqual(await tries(), [200, 200, 200, 200]);
    assert.equal(c.week().acts, 4);
    assert.equal((await call(w, 'POST', '/api/sessions/s-n1/interrupt', {})).status, 200);
    assert.equal(c.week().acts, 4, 'the owner\'s own is not one');
    c.m.stop();
  } finally { await w.done(); }
});

test('suggestions and tasks: one card each, however the owner answers', async () => {
  const w = await world(undefined, null, undefined, {}, { tasks: true });
  try {
    const n = await w.node('idle');
    await sleep(50);
    const c = watching(w);
    const [a, b] = [w.db.addSuggestion('s-n1', 'run the tests'), w.db.addSuggestion('s-n1', 'then commit')];
    w.hub.audit('supervisor', 'suggest', { sessionId: 's-n1' });
    assert.equal((await call(w, 'POST', `/api/suggestions/${a.id}/dismiss`, {})).status, 200);
    assert.deepEqual([c.cards(), c.week().acts], [1, 0], 'the one dismissed, not the other; a suggestion asks');
    c.later(31_000);
    assert.equal(c.cards(), 2);
    n.session('exited'); await sleep(50);
    c.later(60_000);
    n.session('idle'); await sleep(50);
    c.later(60_000);
    assert.equal(c.cards(), 2, 'its session ended and was started again: the same suggestion');
    assert.equal((await call(w, 'POST', `/api/suggestions/${b.id}/accept`, {})).status, 200);
    c.later(60_000);
    assert.equal(c.cards(), 2);
    const quiet = w.db.addSuggestion('s-n1', 'a task sends its worker back'); // no event says so
    assert.equal((await call(w, 'POST', `/api/suggestions/${quiet.id}/dismiss`, {})).status, 200);
    assert.equal(c.cards(), 3, 'answered before the watch saw it');

    const at = new Date().toISOString();
    const { task } = w.db.tasks.add({ key: 'k', objective: 'o', output: 'o', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/x', accountId: null, model: null, maxAttempts: 1, deadlineAt: at, createdBy: 'supervisor' }, at);
    w.db.tasks.update(task.id, { attempts: 0 }, { status: 'suspended' }, at);
    w.hub.event({ kind: 'task.suspended', actor: 'system', data: { task: task.id } });
    assert.equal((await call(w, 'POST', `/api/tasks/${task.id}/confirm`, { ok: true })).status, 200);
    c.later(60_000);
    assert.equal(c.cards(), 4);

    const kept = () => w.db.state('measure.cards', (v) => v).count();
    n.session('gate', { gate: 'trust' }); await sleep(50);
    c.later(31_000);
    assert.deepEqual([c.cards(), kept()], [5, 1]);
    n.close();
    await sleep(100);
    c.later(86_400_000);
    assert.equal(kept(), 1, 'away for a day: it may come back with the same question');
    c.later(31 * 86_400_000);
    assert.equal(kept(), 0, 'away for good: nothing stays behind');
    c.m.stop();
  } finally { await w.done(); }
});

test('a release: the hub that does not serve counts no cards', async () => {
  const old = await world();
  const n = await old.node('busy');
  await sleep(50);
  request(n, 'ls');
  await sleep(50);
  const next = await world(old.dir); // its canary: it recalls the question, but no computer is linked to it
  try {
    const [serving, canary] = [watching(old), watching(next)];
    // A computer the canary has never heard of: what the serving hub keeps about it is not the canary's to drop.
    const fresh = await old.node('busy', { nodeId: 'n2' });
    await sleep(50);
    fresh.session('gate', { gate: 'trust' });
    await sleep(50);
    for (let i = 0; i < 4; i++) { serving.later(31_000); canary.later(31_000); }
    assert.equal(serving.cards(), 2);
    fresh.session('busy');
    await sleep(50);
    n.session('busy');
    await sleep(50);
    request(n, 'ls again');
    await sleep(50);
    canary.later(120_000);
    assert.equal(canary.cards(), 2);
    old.hub.standby();
    serving.later(120_000);
    assert.equal(serving.cards(), 2);
    serving.m.stop(); canary.m.stop();
  } finally { await old.done(true); await next.done(); }
});

test('the book: weeks apart, the first one marked as begun midway, a year kept, what it cannot read left out', async () => {
  const w = await world();
  try {
    const book = new MeasureBook(w.db);
    const monday = new Date(2026, 2, 2, 12).getTime();
    const week = (i: number, days = 0) => new Date(2026, 2, 2 + i * 7 + days, 12).getTime();
    book.looked(60_000, week(0, 2));
    book.add('cards', 1, week(2));
    assert.deepEqual(book.weeks().map((x) => [x.week, x.since, x.lookedMs, x.cards]), [['2026-03-16', '2026-03-16', 0, 1], ['2026-03-02', '2026-03-04', 60_000, 0]], 'the week between has no data');
    for (let i = 3; i < WEEKS_KEPT + 5; i++) book.open(week(i));
    assert.equal(book.weeks().length, WEEKS_KEPT);
    assert.ok(!book.weeks().some((x) => x.week === weekOf(monday)));
    w.db.state('measure.weeks', (v) => v).set('2099-01-05', { since: 1 });
    assert.equal(book.weeks().length, WEEKS_KEPT);
  } finally { await w.done(); }
});

test('the book shared with another release: a week it wrote otherwise is left alone, what it added to one stays', async () => {
  const w = await world();
  try {
    const raw = w.db.state('measure.weeks', (v) => v as Record<string, unknown>);
    const at = new Date(2026, 2, 4, 12).getTime();
    const book = new MeasureBook(w.db);
    raw.set('2026-03-02', { began: '2026-03-02', cards: 'seven' });
    book.open(at);
    book.add('cards', 1, at);
    assert.deepEqual(raw.get('2026-03-02'), { began: '2026-03-02', cards: 'seven' });
    raw.set('2026-03-02', { since: '2026-03-02', lookedMs: 0, cards: 7, acts: 0, spoken: 3 });
    book.add('cards', 1, at);
    assert.deepEqual(raw.get('2026-03-02'), { since: '2026-03-02', lookedMs: 0, cards: 8, acts: 0, spoken: 3 });
    raw.set(weekOf(Date.now()), { since: '2026-03-02', lookedMs: 0, cards: 7, acts: 0, spoken: 3 });
    const served = (await call(w, 'GET', '/api/measure')).body.weeks[0];
    assert.deepEqual(Object.keys(served).sort(), ['acts', 'cards', 'seconds', 'since', 'week'], 'the route says only what it means to');
  } finally { await w.done(); }
});
