// The workstreams that come back to Lysica (V-13): the day one waits for, and three whole days without a word, each once,
// whatever the hub and the owner's clock went through meanwhile. The test moves the clock. CET is a zone by rule and
// Etc/GMT+8 (eight hours behind UTC) and Etc/GMT-9 (nine ahead) are bare offsets: none is a place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NewFleetEvent } from '@fleet/protocol';
import { EventDesk } from '../events/index.ts';
import type { Hub } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { Workstreams } from '../workstreams/index.ts';
import { WorkstreamReminders } from './index.ts';

const at = (iso: string): number => Date.parse(iso);
/** No decision card waits here: how one ends with its to-do is cards.test.ts. */
const NO_CARDS = { open: () => [], takeBack: () => assert.fail('there is no card') };

/** A hub's data folder with workstreams in it and the source behind the event desk, on the test's clock and in the owner's zone. `patience`: the days the owner's file gives a domain (V-17). */
function bench(start: string, zone = 'Etc/UTC', patience: Record<string, number> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-reminders-'));
  const clock = { now: at(start), zone };
  const log: NewFleetEvent[] = [];
  /** A hub on that folder; `serve` is this hub getting the port. */
  const boot = () => {
    const db = new Db(dir);
    const hub = { db, bus: new EventEmitter(), handingOver: false, event: (e: NewFleetEvent) => { log.push(e); }, audit: () => {} };
    const source = new WorkstreamReminders(hub, () => clock.zone, NO_CARDS, () => clock.now, (domain) => patience[domain]);
    const desk = new EventDesk(hub as unknown as Hub, [source], { now: () => new Date(clock.now) });
    return { db, source, desk, end: () => { desk.standby(); db.close(); }, workstreams: new Workstreams(db, () => clock.now) };
  };
  let up: ReturnType<typeof boot> | null = null;
  const b = {
    clock, log, boot,
    get hub() { return up!; },
    down() { up?.end(); up = null; },
    up() { b.down(); up = boot(); up.desk.serve(); },
    /** The clock says `iso`, and the hub that runs looks. */
    to(iso: string) { clock.now = at(iso); up!.source.tick(); return b.keys(); },
    /** The source and the key of every event that waits, sorted. */
    keys: () => up!.desk.list().events.map((e) => `${e.source} ${up!.desk.get(e.id).key}`).sort(),
    open: (words: Record<string, unknown> = {}) => up!.workstreams.open({ objective: 'The passports', done: 'both are in the drawer', ...words }, 'supervisor').id,
    waits: (id: number, day: string) => up!.workstreams.update(id, { waits: { kind: 'date', what: day } }, 'supervisor'),
    done() { b.down(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
  b.up();
  return b;
}

test('V-13 AC-1: when the day a workstream waits for has come, one event names it, within a minute and with nobody asking', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: at('2030-01-14T23:59:59.500Z') });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-reminders-'));
  const db = new Db(dir);
  const desk = new EventDesk({ db, handingOver: false, event: () => {}, audit: () => {} } as unknown as Hub, [new WorkstreamReminders({ db, bus: new EventEmitter() }, () => 'Etc/UTC', NO_CARDS)]);
  try {
    const workstreams = new Workstreams(db);
    const [{ id }, other] = [1, 2].map(() => workstreams.open({ objective: 'The passports', done: 'both are in the drawer' }, 'human'));
    workstreams.update(id, { waits: { kind: 'date', what: '2030-01-15' } }, 'supervisor');
    workstreams.update(other.id, { waits: { kind: 'date', what: '2030-01-16' } }, 'supervisor');
    desk.serve(); // it looks as it starts, half a second too early: the worst there can be
    t.mock.timers.tick(499);
    assert.equal(desk.list().waiting, 0, 'not before the day');
    t.mock.timers.tick(60_000);
    assert.deepEqual(desk.list().events.map((e) => [e.source, e.kind, desk.get(e.id).payload]), [['workstream.due', 'workstream.due', { workstream: id, day: '2030-01-15' }]]);
    t.mock.timers.tick(3_600_000);
    assert.equal(desk.list().waiting, 1, 'once');
  } finally {
    desk.standby();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('V-13 AC-1: the day begins on the owner\'s clock, also when summer time begins or ends', () => {
  const b = bench('2027-03-20T12:00Z', 'CET');
  try {
    // The clock goes from an hour ahead of UTC to two on 28 March 2027, and back on 31 October.
    for (const day of ['2027-03-28', '2027-03-29', '2027-10-31', '2027-11-01']) b.waits(b.open(), day);
    const due = (iso: string) => b.to(iso).filter((k) => k.startsWith('workstream.due')).map((k) => k.split(' ')[1]);
    assert.deepEqual([due('2027-03-27T22:59:59Z'), due('2027-03-27T23:00Z')], [[], ['1:2027-03-28']]);
    assert.deepEqual([due('2027-03-28T21:59:59Z').length, due('2027-03-28T22:00Z').at(-1)], [1, '2:2027-03-29']);
    assert.deepEqual([due('2027-10-30T21:59:59Z').length, due('2027-10-30T22:00Z').at(-1)], [2, '3:2027-10-31']);
    assert.deepEqual([due('2027-10-31T22:59:59Z').length, due('2027-10-31T23:00Z').at(-1)], [3, '4:2027-11-01']);
  } finally { b.done(); }
});

test('V-13 AC-1, AC-2, AC-5: an owner who travels: a day comes where they are now, and no second time where it is still the day before', () => {
  const b = bench('2030-01-10T12:00Z');
  try {
    b.waits(b.open(), '2030-01-15');
    b.open(); // nothing is written on it after the tenth
    b.clock.zone = 'Etc/GMT-9';
    assert.deepEqual(b.to('2030-01-13T14:59:59Z'), []);
    const quiet = 'workstream.quiet 2:2030-01-10T12:00:00.000Z';
    assert.deepEqual(b.to('2030-01-13T15:00Z'), [quiet], 'the fourteenth begins there');
    b.clock.zone = 'Etc/GMT+8';
    assert.deepEqual(b.to('2030-01-14T15:00Z'), [quiet], 'the fifteenth has begun where they were, and not where they are');
    b.clock.zone = 'Etc/GMT-9';
    assert.deepEqual(b.to('2030-01-14T15:01Z'), ['workstream.due 1:2030-01-15', quiet]);
    b.clock.zone = 'Etc/GMT+8';
    for (const iso of ['2030-01-14T16:00Z', '2030-01-15T08:00Z', '2030-01-16T08:00Z']) assert.equal(b.to(iso).length, 2, iso);
  } finally { b.done(); }
});

test('V-13 AC-2: as the day begins that ends three whole days without a word, one event says the workstream went quiet, whatever else it waits for', () => {
  const b = bench('2030-01-10T00:00:00Z');
  try {
    b.open();
    b.clock.now = at('2030-01-10T23:59:59Z');
    b.hub.workstreams.update(b.open(), { next: 'Ask', waits: { kind: 'person', what: 'the plumber' } }, 'supervisor');
    b.waits(b.open(), '2030-01-10');
    const due = 'workstream.due 3:2030-01-10';
    assert.deepEqual(b.to('2030-01-13T23:59:59Z'), [due], 'the third whole day is not over');
    b.to('2030-01-14T00:00:00Z');
    const quiet = b.hub.desk.list({ source: 'workstream.quiet' }).events.map((e) => b.hub.desk.get(e.id));
    assert.deepEqual(quiet.map((e) => e.payload?.workstream).sort(), [1, 2, 3]);
    for (const e of quiet) assert.deepEqual([e.kind, e.receivedAt, e.payload?.day], ['workstream.quiet', '2030-01-14T00:00:00.000Z', '2030-01-10']);
    assert.equal(b.to('2030-02-14T00:00:00Z').length, 4, 'once');
  } finally { b.done(); }
});

test('V-13 AC-2: three whole days are days of the owner\'s, also when summer time begins or ends in them', () => {
  const b = bench('2027-03-26T22:59:59Z', 'CET'); // the last second of 26 March there
  try {
    b.open();
    assert.deepEqual([b.to('2027-03-29T21:59:59Z').length, b.to('2027-03-29T22:00Z').length], [0, 1], 'the 27th, the 28th, which has 23 hours, and the 29th');
    b.clock.now = at('2027-10-28T21:59:59Z');
    b.hub.workstreams.add(1, { kind: 'note', text: 'Asked again' }, 'supervisor');
    assert.deepEqual([b.to('2027-10-31T22:59:59Z').length, b.to('2027-10-31T23:00Z').length], [1, 2], 'the 29th, the 30th and the 31st, which has 25');
  } finally { b.done(); }
});

test('V-13 AC-2, AC-5: something written on it ends the silence; the next one is another', () => {
  const b = bench('2030-01-10T12:00Z');
  try {
    const id = b.open();
    assert.equal(b.to('2030-01-13T12:00Z').length, 0);
    b.hub.workstreams.add(id, { kind: 'note', text: 'The office is closed' }, 'human');
    assert.equal(b.to('2030-01-16T12:00Z').length, 0);
    assert.deepEqual(b.to('2030-01-17T00:00Z'), [`workstream.quiet ${id}:2030-01-13T12:00:00.000Z`]);
    b.hub.workstreams.add(id, { kind: 'event', text: 'The office answered' }, 'supervisor');
    assert.equal(b.to('2030-01-21T00:00Z').length, 2);
    b.clock.now = at('2030-02-10T12:00Z');
    b.waits(id, '2030-02-01');
    const since = (iso: string) => b.to(iso).filter((k) => k.startsWith('workstream.quiet')).length;
    assert.deepEqual([since('2030-02-13T23:59Z'), since('2030-02-14T00:00Z')], [2, 3], 'a day long over makes no silence of what was written today');
  } finally { b.done(); }
});

test('V-13 AC-3: while it waits for a day to come, or for one with fewer than three whole days since, no event says it went quiet', () => {
  const b = bench('2030-01-01T12:00Z');
  try {
    b.waits(b.open(), '2030-02-01');
    b.waits(b.open(), '9999-12-31');
    const quiet = (iso: string) => b.to(iso).filter((k) => k.startsWith('workstream.quiet'));
    for (const iso of ['2030-01-05T00:00Z', '2030-01-31T23:59Z', '2030-02-01T00:00Z', '2030-02-04T23:59:59Z']) assert.deepEqual(quiet(iso), [], iso);
    assert.deepEqual(quiet('2030-02-05T00:00Z'), ['workstream.quiet 1:2030-01-01T12:00:00.000Z']);
  } finally { b.done(); }
});

test('V-13 AC-4: days that began while no hub ran are brought as the next one starts, and once', () => {
  const b = bench('2030-01-10T12:00Z');
  try {
    b.waits(b.open(), '2030-01-12');
    b.open();
    b.down();
    b.clock.now = at('2030-01-15T09:30Z');
    b.up();
    const all = ['workstream.due 1:2030-01-12', 'workstream.quiet 2:2030-01-10T12:00:00.000Z'];
    assert.deepEqual(b.keys(), all, 'what waited for the twelfth has had two whole days since');
    b.up();
    assert.deepEqual(b.keys(), all);
    b.down();
    b.clock.now = at('2030-01-30T09:30Z');
    b.up();
    assert.deepEqual(b.keys(), [all[0], 'workstream.quiet 1:2030-01-10T12:00:00.000Z', all[1]]);
  } finally { b.done(); }
});

test('V-13 AC-5: a day or a silence that was brought is not brought again: decided, after a restart, with the same day set again, or with two hubs on the file during a release', () => {
  const b = bench('2030-01-10T12:00Z');
  try {
    const id = b.open();
    b.waits(id, '2030-01-12');
    b.open();
    const all = ['workstream.due 1:2030-01-12', 'workstream.quiet 2:2030-01-10T12:00:00.000Z'];
    b.to('2030-01-12T00:00Z');
    // The hub of a release beside this one: both have the port for a moment, and each looks.
    const next = b.boot();
    next.desk.serve();
    assert.deepEqual(b.keys(), all.slice(0, 1));
    b.clock.now = at('2030-01-14T00:00Z');
    next.source.tick();
    assert.deepEqual(b.to('2030-01-14T00:00Z'), all);
    next.end();
    b.waits(id, '2030-01-12');
    assert.deepEqual(b.to('2030-01-14T00:01Z'), all, 'the same day set again');
    b.waits(id, '2030-02-12');
    b.waits(id, '2030-01-12');
    assert.deepEqual(b.to('2030-01-14T00:02Z'), all, 'also with another day in between');
    b.hub.desk.triage(1, { outcome: 'attached', ref: `workstream:${id}` }, 'supervisor');
    b.hub.desk.triage(2, { outcome: 'noted' }, 'supervisor');
    b.up();
    assert.deepEqual(b.to('2030-01-14T00:03Z'), []);
    assert.equal(b.log.filter((e) => e.kind === 'event.kept').length, 2);
  } finally { b.done(); }
});

/** A hub that starts anew each day for `days` days, with `each` done on that day, and whatever came back settled at once: the day and the key of each. */
function daily(b: ReturnType<typeof bench>, days: number, each: (day: number) => void = () => {}): string[] {
  const came: string[] = [];
  const first = b.clock.now;
  for (let day = 0; day < days; day++) {
    b.clock.now = first + day * 86_400_000;
    b.up(); // as it starts it forgets what is old, then looks
    each(day);
    b.hub.source.tick();
    for (const e of b.hub.desk.list().events) {
      came.push(`${new Date(b.clock.now).toISOString().slice(0, 10)} ${e.source} ${b.hub.desk.get(e.id).key}`);
      b.hub.desk.triage(e.id, { outcome: 'noted' }, 'supervisor');
    }
  }
  return came;
}

test('V-13 AC-5: a day that was brought never comes again, also once the door has forgotten it: on a matter written on every day, and with the same day set again and again', () => {
  const b = bench('2030-01-10T00:00Z');
  try {
    const [worked, replanned] = [b.open(), b.open()];
    for (const id of [worked, replanned]) b.waits(id, '2030-01-12');
    const came = daily(b, 300, (day) => {
      b.hub.workstreams.add(worked, { kind: 'note', text: 'Asked again' }, 'supervisor');
      if (day % 3 === 0) b.waits(replanned, '2030-01-12');
    });
    assert.deepEqual(came.sort(), [`2030-01-12 workstream.due ${worked}:2030-01-12`, `2030-01-12 workstream.due ${replanned}:2030-01-12`]);
  } finally { b.done(); }
});

test('one nobody touches comes back for its silence alone each time the door has forgotten it, 90 days after it was settled', () => {
  const b = bench('2030-01-10T00:00Z');
  try {
    b.waits(b.open(), '2030-01-12');
    const quiet = 'workstream.quiet 1:2030-01-10T00:00:00.000Z';
    assert.deepEqual(daily(b, 300), ['2030-01-12 workstream.due 1:2030-01-12', `2030-01-16 ${quiet}`, `2030-04-17 ${quiet}`, `2030-07-17 ${quiet}`, `2030-10-16 ${quiet}`]);
  } finally { b.done(); }
});

/** A to-do as one call keeps it, with its day if it has one. */
const todo = (who: 'owner' | 'lysica', day?: string) => ({ objective: 'Buy a lamp', done: 'it stands on the desk', todo: who, ...(day ? { waits: { kind: 'date', what: day } } : {}) });

test('A-13 AC-3: the day of a to-do of the owner\'s is brought once and nothing after it, in 300 days with a hub that starts anew on each, also when its next step changed meanwhile; of one closed before its day nothing is', () => {
  const b = bench('2030-01-10T00:00Z');
  try {
    const [plain, stepped, closed] = [1, 2, 3].map(() => b.open(todo('owner', '2030-01-12')));
    b.hub.workstreams.update(stepped, { next: 'Ask the shop' }, 'supervisor');
    const came = daily(b, 300, (day) => { if (day === 1) b.hub.workstreams.close(closed, { lesson: 'It was bought a day early.' }, 'supervisor'); });
    assert.deepEqual(came.sort(), [`2030-01-12 workstream.due ${plain}:2030-01-12`, `2030-01-12 workstream.due ${stepped}:2030-01-12`]);
  } finally { b.done(); }
});

test('A-13: while a to-do is the owner\'s and no day of it has come, nothing of it comes back; one of hers just as old does after three whole days, and so does the owner\'s once it is handed to her', () => {
  const b = bench('2030-01-10T00:00Z');
  try {
    const [theirs, hers, handed] = [b.open(todo('owner')), b.open(todo('lysica')), b.open(todo('owner'))];
    const came = daily(b, 90, (day) => { if (day === 50) b.hub.workstreams.update(handed, { todo: 'lysica' }, 'supervisor'); });
    assert.deepEqual(came, [`2030-01-14 workstream.quiet ${hers}:2030-01-10T00:00:00.000Z`, `2030-03-05 workstream.quiet ${handed}:2030-03-01T00:00:00.000Z`]);
    assert.equal(b.hub.workstreams.get(theirs).closed, undefined, 'it is open, and in the list');
  } finally { b.done(); }
});

test('V-17 AC-3: a quiet workstream comes back after the whole days its own domain sets, and after 3 where that sets none, where the file has no such domain and in no domain; its parent\'s do not count', () => {
  const b = bench('2030-01-10T12:00Z', 'Etc/UTC', { bakery: 1, band: 7 });
  try {
    const [bakery, band] = [b.open({ domain: 'bakery' }), b.open({ domain: 'band' })];
    const rest = [b.open(), b.open({ domain: 'home' }), b.open({ domain: 'an old label' }), b.open({ parent: band })];
    const quiet = (iso: string) => b.to(iso).map((k) => Number(/^workstream\.quiet (\d+):/.exec(k)?.[1]));
    assert.deepEqual([quiet('2030-01-11T23:59:59Z'), quiet('2030-01-12T00:00Z')], [[], [bakery]], 'one whole day, the 11th');
    assert.deepEqual([quiet('2030-01-13T23:59:59Z'), quiet('2030-01-14T00:00Z')], [[bakery], [bakery, ...rest]], 'three');
    assert.deepEqual([quiet('2030-01-17T23:59:59Z').includes(band), quiet('2030-01-18T00:00Z').includes(band)], [false, true], 'seven, the 11th to the 17th');
  } finally { b.done(); }
});

test('V-17 AC-3: the days of its domain count from the day it waited for, begin anew with each word, go by the domain it is in now, and never bring a to-do of the owner\'s', () => {
  const b = bench('2030-01-10T12:00Z', 'Etc/UTC', { bakery: 1, band: 7 });
  try {
    const [dated, written, moved] = [1, 2, 3].map(() => b.open({ domain: 'bakery' }));
    b.open({ ...todo('owner'), domain: 'bakery' });
    b.waits(dated, '2030-01-20');
    const quiet = (iso: string) => b.to(iso).filter((k) => k.startsWith('workstream.quiet')).map((k) => k.split(' ')[1].slice(0, 12));
    b.clock.now = at('2030-01-11T12:00Z');
    b.hub.workstreams.add(written, { kind: 'note', text: 'Asked again' }, 'supervisor');
    b.hub.workstreams.update(moved, { domain: 'band' }, 'supervisor');
    assert.deepEqual([quiet('2030-01-12T23:59:59Z'), quiet('2030-01-13T00:00Z')], [[], [`${written}:2030-01-11`]]);
    assert.deepEqual([quiet('2030-01-18T23:59:59Z').length, quiet('2030-01-19T00:00Z').at(-1)], [1, `${moved}:2030-01-11`], 'seven days since it moved');
    assert.deepEqual([quiet('2030-01-21T23:59:59Z').length, quiet('2030-01-22T00:00Z')[0]], [2, `${dated}:2030-01-10`], 'one whole day after the day it waited for');
    assert.equal(quiet('2030-04-01T00:00Z').length, 3, 'the owner\'s is never asked after');
  } finally { b.done(); }
});

test('V-13 AC-4: a day is brought until it is 80 days ago; after a longer time without a hub the silence brings the workstream back in its place', () => {
  const after = (start: string, day: string) => {
    const b = bench('2030-01-10T12:00Z');
    try {
      b.waits(b.open(), day);
      b.down();
      b.clock.now = at(start);
      b.up();
      return b.keys();
    } finally { b.done(); }
  };
  const quiet = 'workstream.quiet 1:2030-01-10T12:00:00.000Z';
  assert.deepEqual(after('2030-04-01T23:59:59Z', '2030-01-12'), ['workstream.due 1:2030-01-12', quiet]);
  assert.deepEqual(after('2030-04-02T00:00:00Z', '2030-01-12'), [quiet]);
  // As long over when it was set: nothing at once, and its silence as any other's.
  assert.deepEqual([after('2030-01-13T23:59:59Z', '2029-10-22'), after('2030-01-14T00:00:00Z', '2029-10-22')], [[], [quiet]]);
});

test('V-13 AC-6: one closed, or set to wait for another day, before its day comes brings nothing for the old one, also in the last second', () => {
  const b = bench('2030-01-10T12:00Z');
  try {
    const [closed, moved, cleared, late] = [1, 2, 3, 4].map(() => b.open());
    for (const id of [closed, moved, cleared, late]) b.waits(id, '2030-01-12');
    b.to('2030-01-11T23:59:40Z');
    b.clock.now = at('2030-01-11T23:59:59Z');
    b.hub.workstreams.close(closed, { lesson: 'The office sends them by post.' }, 'human');
    b.waits(moved, '2030-01-13');
    b.hub.workstreams.update(cleared, { next: 'Go there', waits: null }, 'supervisor');
    // The day has come, and it ends before the hub has looked: it is no open workstream any more.
    b.clock.now = at('2030-01-12T00:00:05Z');
    b.hub.workstreams.close(late, { lesson: 'The office sends them by post.' }, 'human');
    assert.deepEqual(b.to('2030-01-12T00:00:10Z'), []);
    assert.deepEqual(b.to('2030-01-13T00:00:10Z'), [`workstream.due ${moved}:2030-01-13`]);
    b.to('2030-03-01T00:00Z');
    assert.deepEqual(b.keys().filter((k) => / [14]:/.test(k)), [], 'nor does a closed one go quiet');
  } finally { b.done(); }
});

test('V-13 AC-7: an event holds the workstream\'s number and the day, in Fleet\'s own words, and nothing that is written on it', () => {
  const b = bench('2030-01-10T12:00Z');
  try {
    const id = b.open({ objective: 'PLANTED objective', done: 'PLANTED done', domain: 'PLANTED domain' });
    b.hub.workstreams.add(id, { kind: 'note', text: 'PLANTED note' }, 'human');
    b.hub.workstreams.update(id, { next: 'PLANTED step', waits: { kind: 'date', what: '2030-01-12' } }, 'supervisor');
    const spoken = b.open();
    b.hub.workstreams.update(spoken, { next: 'PLANTED step', waits: { kind: 'person', what: 'PLANTED person' } }, 'supervisor');
    b.to('2030-01-12T00:00Z');
    b.to('2030-01-16T00:00Z');
    const whole = b.hub.desk.list().events.map((e) => b.hub.desk.get(e.id));
    assert.deepEqual(whole.map((e) => ({ source: e.source, kind: e.kind, key: e.key, summary: e.summary, payload: e.payload, domain: e.domain })), [
      { source: 'workstream.due', kind: 'workstream.due', key: '1:2030-01-12', summary: 'Workstream 1 waited for 2030-01-12, and that day has come', payload: { workstream: 1, day: '2030-01-12' }, domain: undefined },
      ...[2, 1].map((n) => ({ source: 'workstream.quiet', kind: 'workstream.quiet', key: `${n}:2030-01-10T12:00:00.000Z`, summary: `Workstream ${n} went quiet: nothing was written on it since 2030-01-10`, payload: { workstream: n, day: '2030-01-10' }, domain: undefined })),
    ]);
    assert.doesNotMatch(JSON.stringify([whole, b.log, b.hub.desk.list()]), /PLANTED/);
  } finally { b.done(); }
});

test('a hundred that come back on one morning are all kept by one look, none turned away, so they are one note', () => {
  const b = bench('2030-01-09T12:00Z');
  try {
    for (let i = 0; i < 100; i++) {
      if (i === 50) b.clock.now = at('2030-01-10T12:00:01Z'); // 60 a day at most
      b.waits(b.open(), '2030-01-12');
    }
    b.to('2030-01-12T00:00:10Z');
    const { waiting, sources } = b.hub.desk.list();
    assert.deepEqual([waiting, sources], [100, [{ id: 'workstream.due', waiting: 100 }, { id: 'workstream.quiet', waiting: 0 }]]);
    assert.deepEqual(b.hub.db.outside.waitingAfter(0), { newest: 100, since: '2030-01-12T00:00:10.000Z' });
    assert.equal(b.hub.db.outside.waitingAfter(100), null);
    b.to('2030-01-12T00:00:40Z');
    assert.equal(b.hub.desk.list().waiting, 100, 'and the next look brings nothing, no mark that some were turned away either');
  } finally { b.done(); }
});

test('one workstream that cannot be read by its days holds up no other, and the log says which', (t) => {
  const b = bench('2030-01-10T12:00Z');
  const said = t.mock.method(console, 'error', () => {});
  try {
    const bad = b.open(), good = b.open();
    b.hub.db.state('workstreams', (v) => v).set(String(bad), { ...b.hub.workstreams.get(bad), updatedAt: 'PLANTED' });
    assert.deepEqual(b.to('2030-01-14T00:00Z'), [`workstream.quiet ${good}:2030-01-10T12:00:00.000Z`]);
    assert.match(String(said.mock.calls[0].arguments[0]), new RegExp(`^\\[fleet-hub\\] workstream ${bad} could not come back: `));
  } finally { said.mock.restore(); b.done(); }
});
