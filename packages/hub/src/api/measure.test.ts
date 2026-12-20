// The measure on a real hub (docs/spec.md «The measure»): who may report and read it, time counted once, a card per
// question and not per restart, and weeks without data left out. The watch's timer is an hour away: a test looks by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { MeasureBook, MeasureWatch, WEEKS_KEPT } from '../measure/index.ts';
import { weekOf } from '../rules/index.ts';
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
  n.session('awaiting-permission', asks('rm notes.txt'));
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
    back.session('awaiting-permission', asks('rm notes.txt'));
    // The stand-in's first report says busy: the question ended while the hub was down, and this is a new one.
    await sleep(50);
    again.later(31_000);
    assert.equal(again.cards(), 2);
    again.m.stop();
  } finally { await r.done(true); }

  const same = await world(w.dir);
  try {
    const third = watching(same);
    await same.node('awaiting-permission'); // waiting still, but with other words: another question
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
    const ask = async (what: string) => { n.session('awaiting-permission', asks(what)); await sleep(50); };
    const go = async () => { n.session('busy'); await sleep(50); };
    await ask('ls');
    w.hub.audit('supervisor', 'answer', { sessionId: 's-n1' }, { choice: 1 });
    await go();
    c.later(60_000);
    assert.deepEqual([c.cards(), c.week().acts], [0, 1], 'Lysica answered it: an act, not a card');

    await ask('ls');
    assert.equal((await call(w, 'POST', '/api/sessions/s-n1/answer', { choice: 1 })).status, 200);
    await go();
    c.later(60_000);
    assert.deepEqual([c.cards(), c.week().acts], [1, 1]);

    await ask('ls');
    w.hub.markHuman('s-n1'); // keystrokes in its terminal
    await go();
    c.later(60_000);
    assert.equal(c.cards(), 2);

    // A trust is recorded after the node did it: the question is over by then.
    n.session('gate', { gate: 'trust' });
    await sleep(300); // past this hub's typing window
    await go();
    assert.equal(c.cards(), 2);
    w.hub.audit('human', 'trust', { sessionId: 's-n1' });
    assert.equal(c.cards(), 3);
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
    assert.equal((await call(w, 'POST', `/api/suggestions/${b.id}/accept`, {})).status, 200);
    c.later(60_000);
    assert.equal(c.cards(), 2);

    const at = new Date().toISOString();
    const { task } = w.db.tasks.add({ key: 'k', objective: 'o', output: 'o', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/x', accountId: null, model: null, maxAttempts: 1, deadlineAt: at, createdBy: 'supervisor' }, at);
    w.db.tasks.update(task.id, { attempts: 0 }, { status: 'suspended' }, at);
    w.hub.event({ kind: 'task.suspended', actor: 'system', data: { task: task.id } });
    assert.equal((await call(w, 'POST', `/api/tasks/${task.id}/confirm`, { ok: true })).status, 200);
    c.later(60_000);
    assert.equal(c.cards(), 3);
    n.close();
    c.m.stop();
  } finally { await w.done(); }
});

test('a release: the hub that does not serve counts no cards', async () => {
  const old = await world();
  const n = await old.node('busy');
  await sleep(50);
  n.session('awaiting-permission', asks('ls'));
  await sleep(50);
  const next = await world(old.dir); // its canary: it recalls the question, but no computer is linked to it
  try {
    const [serving, canary] = [watching(old), watching(next)];
    canary.later(120_000);
    assert.equal(canary.cards(), 0);
    old.hub.standby();
    serving.later(120_000);
    assert.equal(serving.cards(), 0);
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
