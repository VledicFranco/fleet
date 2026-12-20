// The measure on a real hub (docs/spec.md «The measure»): who may report and read it, time counted once, acts that happened,
// weeks without data left out. Its cards: measure-cards.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MeasureBook, WEEKS_KEPT } from '../measure/index.ts';
import { DRIVE_ALL, weekOf } from '../rules/index.ts';
import { Auth, loadSecrets } from '../auth/index.ts';
import { call, watching } from './measure.testkit.ts';
import { owner, sleep, world } from './world.testkit.ts';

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
