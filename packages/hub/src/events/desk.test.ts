// The event door (ADR-020): any component that implements the port brings events, each is kept once, a burst pushes back
// and leaves its mark, decisions are logged without a word anyone outside wrote, and old ones go.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CARDED_WHERE, EVENT_LIMITS, EVENT_TURNED_AWAY, type CardState, type NewFleetEvent, type NewOutsideEvent } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { Workstreams } from '../workstreams/index.ts';
import { EventDesk, type EventDoor, type EventOriginInfo, type EventSource } from './index.ts';

/** A source of the test's own: nothing in events/ knows it (E-1 AC-4). */
class Sensor implements EventSource {
  door: EventDoor | null = null;
  constructor(readonly name: string, public from: EventOriginInfo[]) {}
  origins() { return this.from; }
  start(door: EventDoor) { this.door = door; }
  stop() { this.door = null; }
}

function bench(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-events-'))) {
  const db = new Db(dir);
  const log: Array<Pick<NewFleetEvent, 'kind' | 'actor' | 'data'>> = [];
  const clock = { now: Date.parse('2027-01-01T00:00:00.000Z') };
  const hub = {
    db, handingOver: false,
    event: (e: NewFleetEvent) => { log.push({ kind: e.kind, actor: e.actor, data: e.data }); },
    audit: (actor: 'human', action: string, _refs: object, data: Record<string, unknown>) => { log.push({ kind: `audit.${action}`, actor, data }); },
  };
  const sensor = new Sensor('sensor', [{ id: 'door', domain: 'household' }, { id: 'roof' }]);
  /** The decision cards the hub keeps, by id, and how each stands. */
  const cards = new Map<string, CardState>();
  const desk = (sources: EventSource[] = [sensor]) => new EventDesk(hub as unknown as Hub, sources, { now: () => new Date(clock.now), cardState: (id) => cards.get(id) ?? null });
  const one = desk();
  one.serve();
  const close = (keep = false) => { one.standby(); db.close(); if (!keep) fs.rmSync(dir, { recursive: true, force: true }); };
  return { dir, db, hub, log, clock, sensor, cards, desk, one, close };
}
const opened = (key: string, more: Partial<NewOutsideEvent> = {}): NewOutsideEvent => ({ kind: 'door.opened', key, summary: 'PLANTED the door opened', payload: { by: 'PLANTED' }, ...more });
const status = (s: number) => (e: unknown) => e instanceof HttpError && e.status === s;

test('E-1 AC-1 (kept and listed), AC-4: what a component of its own brings waits whole, under its source\'s name and domain, and the log gets its id and source alone', () => {
  const b = bench();
  try {
    assert.equal(b.sensor.door!.offer('door', opened('k1', { at: '2026-12-31T23:00:00Z' })), 'kept');
    const { waiting, sources, events } = b.one.list();
    assert.deepEqual([waiting, sources], [1, [{ id: 'sensor.door', domain: 'household', waiting: 1 }, { id: 'sensor.roof', waiting: 0 }]]);
    assert.deepEqual(events, [{ id: 1, source: 'sensor.door', kind: 'door.opened', domain: 'household', key: 'k1', at: '2026-12-31T23:00:00.000Z', receivedAt: '2027-01-01T00:00:00.000Z', summary: 'PLANTED the door opened', payloadBytes: 16, state: 'waiting' }]);
    assert.deepEqual(b.one.get(1), { ...events[0], payload: { by: 'PLANTED' } });
    assert.deepEqual(b.log, [{ kind: 'event.kept', actor: 'system', data: { event: 1, source: 'sensor.door' } }]);
    assert.throws(() => b.one.get(2), status(404));
  } finally { b.close(); }
});

test('nothing shaped like a secret and nothing invisible is stored, in any field', () => {
  const b = bench();
  try {
    const secret = `gh${'p'}_abcdefghijklmnopqrstuvwxyz`;
    b.sensor.from = [{ id: 'door', domain: `home ${secret}` }];
    assert.equal(b.sensor.door!.offer('door', { kind: secret, key: secret, summary: `use\u200b ${secret}`, payload: { [secret]: true, deep: [{ text: `a\u200bb ${secret}` }] } }), 'kept');
    const { kind, domain, summary, payload } = b.one.get(1);
    assert.deepEqual({ kind, domain, summary, payload }, { kind: 'event', domain: 'home [redacted]', summary: 'use [redacted]', payload: { '[redacted]': true, deep: [{ text: 'ab [redacted]' }] } });
    const file = new DatabaseSync(path.join(b.dir, 'fleet.db'), { readOnly: true });
    const row = JSON.stringify(file.prepare('SELECT * FROM outside_events').all());
    file.close();
    assert.ok(row.includes('[redacted]') && !row.includes(secret) && !row.includes('\u200b'));
  } finally { b.close(); }
});

test('an event sent again, or turned away, is not cleaned: it costs the hub next to nothing', () => {
  const b = bench();
  try {
    let read = 0;
    const offer = (key: string) => b.sensor.door!.offer('door', opened(key, { payload: { data: { get text() { read++; return 'x'; } } } }));
    assert.deepEqual([offer('k'), read], ['kept', 1]);
    assert.deepEqual([offer('k'), read], ['seen', 1]);
    for (let i = 1; i < EVENT_LIMITS.waitingPerSource; i++) b.sensor.door!.offer('door', opened(`k${i}`));
    assert.deepEqual([offer('over'), read], ['full', 1]);
  } finally { b.close(); }
});

test('E-1 AC-3: the same event twice from a source is kept once, decided or not; the same key from another source is another event', () => {
  const b = bench();
  try {
    const { door } = b.sensor;
    assert.deepEqual([door!.offer('door', opened('k')), door!.offer('door', opened('k', { summary: 'other words' })), door!.offer('roof', opened('k'))], ['kept', 'seen', 'kept']);
    b.one.triage(1, { outcome: 'ignored' }, 'supervisor');
    assert.equal(door!.offer('door', opened('k')), 'seen');
    assert.equal(b.one.list().waiting, 1);
    assert.equal(b.db.outside.add({ source: 'sensor.roof', key: 'k', kind: 'x', at: '', receivedAt: '', summary: '', payload: null, payloadBytes: 0 }), null, 'the table itself refuses it, whichever hub writes');
  } finally { b.close(); }
});

test('a component cannot speak for an origin it does not have, nor bring what is no event; two cannot share a name', () => {
  const b = bench();
  try {
    assert.throws(() => b.sensor.door!.offer('mail.home', opened('k')), /not an origin of the event source sensor/);
    assert.throws(() => b.sensor.door!.offer('door', opened('k', { kind: EVENT_TURNED_AWAY })));
    assert.throws(() => b.sensor.door!.offer('door', opened('')));
    assert.throws(() => b.desk([new Sensor('a.b', [])]), /cannot be named/);
    assert.throws(() => b.desk([b.sensor, new Sensor('sensor', [])]), /same name/);
    assert.equal(b.one.list().waiting, 0);
  } finally { b.close(); }
});

test('a source that fails holds up no other', (t) => {
  const b = bench();
  try {
    const said = t.mock.method(console, 'error', () => {});
    const broken: EventSource = { name: 'broken', origins: () => { throw new Error('no'); }, start: () => { throw new Error('no'); }, stop: () => { throw new Error('no'); } };
    const next = new Sensor('next', [{ id: 'a' }, { id: 'not an origin' }]);
    const desk = b.desk([broken, next]);
    desk.serve();
    assert.equal(next.door!.offer('a', opened('k')), 'kept');
    assert.deepEqual(desk.list().sources, [{ id: 'next.a', waiting: 1 }]);
    desk.standby();
    assert.equal(next.door, null);
    assert.ok(said.mock.callCount() >= 3);
  } finally { b.close(); }
});

test('a burst is turned away at the source\'s limit and leaves one mark that counts it; another source still gets in', () => {
  const b = bench();
  try {
    const { door } = b.sensor;
    for (let i = 0; i < EVENT_LIMITS.waitingPerSource; i++) assert.equal(door!.offer('door', opened(`k${i}`)), 'kept');
    const lines = b.log.length;
    for (let i = 0; i < 5; i++) { b.clock.now += 1000; assert.equal(door!.offer('door', opened(`over${i}`)), 'full'); }
    assert.equal(door!.offer('door', opened('k0')), 'seen', 'one kept before is seen, not full');
    assert.equal(door!.offer('roof', opened('k0')), 'kept');
    assert.equal(b.one.list().sources[0].waiting, EVENT_LIMITS.waitingPerSource + 1);
    const mark = b.one.get(EVENT_LIMITS.waitingPerSource + 1);
    assert.deepEqual([mark.kind, mark.domain, mark.turnedAway], [EVENT_TURNED_AWAY, 'household', { count: 5, last: '2027-01-01T00:00:05.000Z' }]);
    assert.ok(!JSON.stringify(mark).includes('PLANTED'));
    assert.equal(b.log.length - lines, 2, 'a line for the mark and one for the other source, none per refusal');

    b.one.triage(1, { outcome: 'noted' }, 'supervisor');
    assert.equal(door!.offer('door', opened('over0')), 'kept', 'what was turned away can come again once there is room');
    b.one.triage(mark.id, { outcome: 'noted' }, 'supervisor');
    assert.equal(door!.offer('door', opened('over1')), 'full');
    assert.deepEqual(b.db.outside.list({ state: 'waiting', limit: 1000 }).filter((e) => e.kind === EVENT_TURNED_AWAY).map((e) => e.turnedAway?.count), [1], 'a decided mark counts no more: a new one begins');
  } finally { b.close(); }
});

test('all sources together never have more than 500 waiting, marks aside', () => {
  const b = bench();
  try {
    const many = new Sensor('many', Array.from({ length: 7 }, (_, i) => ({ id: `o${i}` })));
    const desk = b.desk([many]);
    desk.serve();
    const got = many.from.flatMap((o) => Array.from({ length: EVENT_LIMITS.waitingPerSource }, (_, i) => many.door!.offer(o.id, opened(`k${i}`))));
    assert.equal(got.filter((x) => x === 'kept').length, EVENT_LIMITS.waiting);
    const { waiting, sources, events } = desk.list({ limit: 9999 });
    assert.deepEqual([waiting, events.length], [EVENT_LIMITS.waiting + 2, EVENT_LIMITS.list]);
    assert.deepEqual(sources.slice(5).map((s) => s.waiting), [1, 1]);
    desk.standby();
  } finally { b.close(); }
});

test('E-1 AC-2: each of the five outcomes is recorded with who and where, and logged with nothing anyone outside wrote', () => {
  const b = bench();
  try {
    new Workstreams(b.db).open({ objective: 'Sell the car', done: 'it is sold' }, 'human');
    const cases = [['ignored'], ['noted'], ['attached', 'workstream:1'], ['started', 'task:12'], ['carded', 'board:trip-budget']] as const;
    cases.forEach((_, i) => b.sensor.door!.offer('door', opened(`k${i}`)));
    b.log.length = 0;
    const triaged = () => b.log.filter((l) => l.kind === 'audit.event.triage');
    cases.forEach(([outcome, ref], i) => {
      const at = '2027-01-01T00:00:00.000Z';
      assert.deepEqual(b.one.triage(i + 1, { outcome, ref }, 'supervisor'), { id: i + 1, source: 'sensor.door', state: outcome, decided: { by: 'supervisor', at, ...(ref ? { ref } : {}) } });
      assert.deepEqual(triaged()[i], { kind: 'audit.event.triage', actor: 'supervisor', data: { event: i + 1, source: 'sensor.door', outcome, ...(ref ? { ref } : {}) } });
      assert.deepEqual(b.one.list({ state: outcome }).events.map((e) => e.id), [i + 1]);
    });
    assert.deepEqual(b.log.filter((l) => l.kind !== 'audit.event.triage'), [{ kind: 'audit.workstream.entry', actor: 'supervisor', data: { workstream: 1, kind: 'event', outside: true, task: null, event: 3 } }], 'V-17: and the entry the one attached wrote, by ids too');
    assert.equal(b.one.list().waiting, 0);
    assert.throws(() => b.one.triage(99, { outcome: 'noted' }, 'human'), status(404));
  } finally { b.close(); }
});

test('an event goes only to a workstream that is there and open, and one refused is as it was', () => {
  const b = bench();
  try {
    b.sensor.door!.offer('door', opened('k'));
    b.sensor.door!.offer('door', opened('late'));
    b.log.length = 0;
    const attach = (ref: string, id = 1) => () => b.one.triage(id, { outcome: 'attached', ref }, 'supervisor');
    const refuses = (code: number, why: string) => (e: unknown) => status(code)(e) && (e as Error).message === why;
    const streams = new Workstreams(b.db);
    assert.throws(attach('workstream:1'), refuses(404, 'there is no workstream 1'));
    streams.open({ objective: 'Renew the passports', done: 'both are in the drawer' }, 'supervisor');
    // The second is what a looser reading takes for the first workstream.
    for (const ref of ['workstream:passports', 'workstream:0x1', 'workstreams:1', 'task:1', 'board:passports']) assert.throws(attach(ref), refuses(400, 'a workstream is written with its number, such as workstream:3'), ref);
    assert.throws(() => b.one.triage(1, { outcome: 'noted', ref: 'workstream:2' }, 'supervisor'), status(404), 'whatever the outcome');
    assert.deepEqual([b.one.get(1).state, b.log], ['waiting', []]);
    const attached = attach('workstream:1')();
    assert.equal(attached.state, 'attached');

    streams.close(1, { lesson: 'The office opens only on Mondays.' }, 'supervisor');
    const lines = b.log.length;
    assert.deepEqual(attach('workstream:1')(), attached, 'an answer that was lost is given again, though the workstream ended since');
    assert.throws(attach('workstream:1', 2), refuses(409, 'workstream 1 is closed'));
    assert.deepEqual([b.one.get(2).state, b.log.length], ['waiting', lines]);
    assert.equal(b.one.triage(2, { outcome: 'noted', ref: 'workstream:1' }, 'supervisor').state, 'noted', 'a note may still name it');
  } finally { b.close(); }
});

const forDoor = { objective: 'Mend the door', done: 'it closes', waits: { kind: 'document', what: 'word from the door', on: 'source:sensor.door' } };
test('V-17 AC-1: an event that waits names the open workstreams that wait for its source, in the list and alone, also those set to wait after it came; once decided it names none, and neither does one of another source or the mark of those turned away', () => {
  const b = bench();
  try {
    const { door } = b.sensor, streams = new Workstreams(b.db), names = () => b.one.list().events.map((e) => [e.id, e.workstreams]);
    door!.offer('door', opened('k0'));
    door!.offer('roof', opened('k0'));
    assert.ok(b.one.list().events.every((e) => !('workstreams' in e)), 'nobody waits for it');
    for (let i = 0; i < 2; i++) streams.open(forDoor, 'supervisor');
    assert.deepEqual([names(), b.one.get(1).workstreams, b.one.get(1).payload, b.one.get(2).workstreams], [[[1, [1, 2]], [2, undefined]], [1, 2], { by: 'PLANTED' }, undefined]);
    streams.update(1, { next: 'Oil it' }, 'supervisor');
    assert.deepEqual(names(), [[1, [2]], [2, undefined]], 'its wait is over');
    assert.equal('workstreams' in b.db.outside.get(1)!, false, 'looked up, and kept nowhere');
    assert.equal('workstreams' in b.one.triage(1, { outcome: 'noted' }, 'supervisor'), false);
    assert.deepEqual([b.one.list({ state: 'noted' }).events[0].workstreams, b.one.get(1).workstreams], [undefined, undefined]);
    for (let i = 1; i <= EVENT_LIMITS.waitingPerSource + 1; i++) door!.offer('door', opened(`k${i}`));
    const [mark] = b.db.outside.list({ state: 'waiting', limit: 1000 }).filter((e) => e.kind === EVENT_TURNED_AWAY);
    assert.deepEqual([b.one.get(mark.id).workstreams, b.one.get(mark.id - 1).workstreams], [undefined, [2]]);
    const all = b.desk([b.sensor, new Sensor('workstream', [{ id: 'due' }]), new Sensor('clock', [{ id: 'file', problem: 'its file has a mistake', standIn: true }])]);
    assert.deepEqual([all.brings(), all.list().sources.at(-1)], [['sensor.door', 'sensor.roof'], { id: 'clock.file', waiting: 0, problem: 'its file has a mistake' }], 'what can be waited for: not what brings a workstream back itself, nor what only says a problem');
  } finally { b.close(); }
});

test('V-17 AC-1: an event attached to a workstream is written there once, whoever decides and however often, to several in turn; one that cannot be written is not decided either, and no other outcome writes', () => {
  const b = bench();
  try {
    const back = new Sensor('workstream', [{ id: 'due' }]), desk = b.desk([back]), streams = new Workstreams(b.db);
    desk.serve();
    for (let i = 0; i < 2; i++) streams.open(forDoor, 'supervisor');
    const events = (id: number) => streams.timeline(id).entries.filter((e) => e.kind === 'event').map((e) => [e.source, e.outside, e.event, e.text, e.at]);
    const attach = (event: number, to: number, by: 'human' | 'supervisor' = 'supervisor') => b.one.triage(event, { outcome: 'attached', ref: `workstream:${to}` }, by).state;
    const lines = () => b.log.filter((l) => l.kind === 'audit.workstream.entry').map((l) => [l.actor, l.data!.workstream, l.data!.event]);
    for (const k of ['k1', 'k2', 'k3']) b.sensor.door!.offer('door', opened(k));
    b.clock.now += 60_000;
    const at = '2027-01-01T00:01:00.000Z', line = (event: number) => ['fleet', true, event, 'sensor.door: PLANTED the door opened', at];
    for (const to of [1, 1, 2]) attach(1, to);
    b.one.triage(1, { outcome: 'noted', ref: 'workstream:1' }, 'supervisor');
    attach(1, 1);
    attach(2, 1, 'human');
    assert.deepEqual([events(1), events(2)], [[line(1), line(2)], [line(1)]], 'an entry stays, whatever is decided after it');
    assert.deepEqual(lines(), [['supervisor', 1, 1], ['supervisor', 2, 1], ['human', 1, 2]]);
    assert.ok(!JSON.stringify(b.log).includes('PLANTED'));
    assert.equal(streams.get(1).waits?.on, 'source:sensor.door', 'the wait is hers to end');

    back.door!.offer('due', { kind: 'workstream.due', key: '1:2027-01-01', summary: 'Workstream 1 waited for 2027-01-01, and that day has come' });
    const { id } = b.one.list({ source: 'workstream.due' }).events[0];
    assert.deepEqual([attach(id, 1), events(1).length, lines().length], ['attached', 2, 3], 'what brought it back says nothing its timeline lacks');

    for (let { total } = streams.timeline(2); total < 1000; total++) streams.add(2, { kind: 'note', text: 'n' }, 'human');
    const before = b.log.length;
    assert.throws(() => attach(3, 2), (e) => status(409)(e) && /1000 entries/.test((e as Error).message));
    assert.deepEqual([b.one.get(3).state, b.log.length, streams.timeline(2).total], ['waiting', before, 1000]);
    // And the other way round: a decision that cannot be kept leaves no entry.
    b.db.outside.decide = () => { throw new Error('the disk is full'); };
    assert.throws(() => attach(3, 1), /the disk is full/);
    assert.deepEqual([events(1).length, b.one.get(3).state], [2, 'waiting']);
    desk.standby();
  } finally { b.close(); }
});

test('H-9: an event is carded to a decision card that waits for the owner as card:<id>, never to one nobody made or one that ended; to a card of the board as board:<id>, as before', () => {
  const b = bench();
  try {
    b.sensor.door!.offer('door', opened('k1'));
    b.sensor.door!.offer('door', opened('k2'));
    b.sensor.door!.offer('door', opened('k3'));
    for (const [ended, state] of [['0b9f6c1e-0000-4000-8000-00000000000a', 'answered'], ['0b9f6c1e-0000-4000-8000-00000000000b', 'expired'], ['0b9f6c1e-0000-4000-8000-00000000000c', 'withdrawn']] as const) {
      b.cards.set(ended, state);
      assert.throws(() => b.one.triage(3, { outcome: 'carded', ref: `card:${ended}` }, 'supervisor'), (e) => status(409)(e) && (e as Error).message.startsWith(`decision card ${ended} waits for the owner no more (${state})`));
    }
    assert.equal(b.one.get(3).state, 'waiting', 'the owner would never see it on that card: it waits for her still');
    const card = '0b9f6c1e-0000-4000-8000-000000000000';
    assert.throws(() => b.one.triage(1, { outcome: 'carded', ref: `card:${card}` }, 'supervisor'), (e) => status(404)(e) && (e as Error).message === `there is no decision card ${card}`);
    assert.equal(b.one.get(1).state, 'waiting', 'the owner was never asked: it waits for her still');
    assert.throws(() => new EventDesk(b.hub as unknown as Hub, []).triage(1, { outcome: 'carded', ref: `card:${card}` }, 'supervisor'), status(404), 'a hub without decision cards keeps none');
    b.cards.set(card, 'open');
    assert.deepEqual(b.one.triage(1, { outcome: 'carded', ref: `card:${card}` }, 'supervisor').decided?.ref, `card:${card}`);
    assert.deepEqual(b.one.triage(2, { outcome: 'carded', ref: 'board:trip' }, 'supervisor').decided?.ref, 'board:trip');
    assert.deepEqual([b.one.get(1).state, b.one.get(2).state], ['carded', 'carded']);
    assert.match(CARDED_WHERE, /card:<id> for a decision card that still waits for the owner, board:<id> for a card of your board that asks the owner \(board_pin, a line with needsOwner\)\. You ask the owner yourself with fleet_card_ask/);
  } finally { b.close(); }
});

test('a decision can be changed and each change is logged, the same one again is not; the owner\'s is not Lysica\'s to change', () => {
  const b = bench();
  try {
    b.sensor.door!.offer('door', opened('k'));
    b.log.length = 0;
    b.one.triage(1, { outcome: 'started', ref: 'task:1' }, 'supervisor');
    b.one.triage(1, { outcome: 'started', ref: 'task:1' }, 'supervisor');
    b.one.triage(1, { outcome: 'started', ref: 'task:2' }, 'supervisor');
    b.one.triage(1, { outcome: 'ignored' }, 'human');
    assert.throws(() => b.one.triage(1, { outcome: 'noted' }, 'supervisor'), status(409));
    assert.deepEqual(b.log.map((l) => [l.actor, l.data!.outcome, l.data!.ref]), [['supervisor', 'started', 'task:1'], ['supervisor', 'started', 'task:2'], ['human', 'ignored', undefined]]);
    assert.deepEqual(b.one.get(1).decided, { by: 'human', at: '2027-01-01T00:00:00.000Z' }, 'the reference of the decision before is gone with it');
  } finally { b.close(); }
});

test('a decided event goes after 90 days or once 5,000 newer ones are decided, its key with it; a waiting one never', () => {
  const b = bench();
  try {
    const { door } = b.sensor;
    for (const k of ['old', 'waits', 'new']) door!.offer('door', opened(k));
    b.one.triage(1, { outcome: 'noted' }, 'supervisor');
    b.clock.now += (EVENT_LIMITS.decidedDays - 1) * 86_400_000;
    b.one.triage(3, { outcome: 'noted' }, 'supervisor');
    assert.equal(b.one.get(1).state, 'noted');
    b.clock.now += 2 * 86_400_000;
    b.one.standby(); b.one.serve(); // what its daily timer does
    assert.throws(() => b.one.get(1), status(404));
    assert.deepEqual([b.one.get(2).state, b.one.get(3).state], ['waiting', 'noted']);
    assert.equal(b.sensor.door!.offer('door', opened('old')), 'kept');
    b.db.outside.prune('', 0);
    assert.deepEqual([b.one.list().events.map((e) => e.key), b.one.list({ state: 'noted' }).events], [['waits', 'old'], []]);
  } finally { b.close(); }
});

test('a timer forgets what is old once a day, and not on a hub another one has replaced', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const DAY = 86_400_000;
  const b = bench();
  const decideOne = (key: string): number => {
    b.sensor.door!.offer('door', opened(key));
    const { id } = b.one.list().events[0];
    b.one.triage(id, { outcome: 'noted' }, 'supervisor');
    b.clock.now += (EVENT_LIMITS.decidedDays + 1) * DAY;
    return id;
  };
  const kept = () => b.one.list({ state: 'noted' }).events.map((e) => e.key);
  try {
    decideOne('first');
    t.mock.timers.tick(DAY - 1);
    assert.deepEqual(kept(), ['first'], 'not before a day has passed');
    t.mock.timers.tick(1);
    assert.deepEqual(kept(), []);

    decideOne('second');
    b.one.standby();
    t.mock.timers.tick(2 * DAY);
    assert.deepEqual(kept(), ['second'], 'the database is the other hub\'s to change');
    b.one.serve();
    assert.deepEqual(kept(), [], 'it goes on once the port is this hub\'s again');
    decideOne('third');
    t.mock.timers.tick(DAY);
    assert.deepEqual(kept(), []);
  } finally { b.close(); }
});

test('past the cap the events decided longest ago go, at the decision that passes it', () => {
  const b = bench();
  try {
    const { door } = b.sensor;
    const keys = (state: 'waiting' | 'noted') => b.db.outside.list({ state, limit: 9999 }).map((e) => e.key);
    for (const k of ['a', 'b', 'c', 'waits', 'last']) door!.offer('door', opened(k));
    for (const id of [2, 1, 3]) { b.clock.now += 1000; b.one.triage(id, { outcome: 'noted' }, 'supervisor'); }
    b.db.outside.prune('', 2);
    assert.deepEqual([keys('noted'), keys('waiting')], [['c', 'a'], ['waits', 'last']], 'b was decided first');

    // Filled to the cap with events decided between those two and now.
    const at = new Date(b.clock.now + 1000).toISOString();
    const file = new DatabaseSync(path.join(b.dir, 'fleet.db'));
    file.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${EVENT_LIMITS.decided - 2})
      INSERT INTO outside_events (source, key, kind, at, received_at, summary, payload_bytes, state, decided_by, decided_at) SELECT 'sensor.door', 'n' || i, 'x', '', '', 'x', 0, 'noted', 'supervisor', '${at}' FROM n`);
    file.close();
    b.clock.now += 2000;
    b.one.triage(5, { outcome: 'noted' }, 'supervisor');
    const left = keys('noted');
    assert.deepEqual([left.length, left[0], left.at(-1)], [EVENT_LIMITS.decided, 'last', 'c'], 'a went, and nothing else');
    assert.deepEqual(keys('waiting'), ['waits']);
  } finally { b.close(); }
});

test('a hub on standby keeps nothing and decides nothing; the one that replaced it has the same queue', () => {
  const b = bench();
  try {
    const door = b.sensor.door!;
    door.offer('door', opened('k'));
    b.one.standby();
    b.hub.handingOver = true;
    const db = new Db(b.dir);
    const next = new Sensor('sensor', b.sensor.from);
    const other = new EventDesk({ ...b.hub, db, handingOver: false } as unknown as Hub, [next]);
    other.serve();
    assert.equal(door.offer('door', opened('k2')), 'standby', 'what a source still had in hand');
    assert.throws(() => b.one.triage(1, { outcome: 'noted' }, 'human'), status(503));
    assert.deepEqual([next.door!.offer('door', opened('k')), next.door!.offer('door', opened('k2'))], ['seen', 'kept']);
    assert.equal(other.list().waiting, 2);
    other.standby();
    db.close();
  } finally { b.close(); }
});

test('the sources run only while this hub has the port, and the door is open whenever one of them runs', () => {
  const b = bench();
  try {
    const did: string[] = [];
    const offer = (door: EventDoor) => door.offer('a', opened(`k${did.length}`));
    let held: EventDoor;
    const source: EventSource = { name: 'chat', origins: () => [{ id: 'a' }], start: (door) => { held = door; did.push(`start ${offer(door)}`); }, stop: () => { did.push(`stop ${offer(held)}`); } };
    const desk = b.desk([source]);
    desk.standby();
    assert.deepEqual(did, [], 'a hub on trial beside the one that serves');
    desk.serve();
    desk.serve();
    desk.standby();
    desk.standby();
    assert.deepEqual(did, ['start kept', 'stop standby']);
    desk.serve();
    assert.deepEqual(did.slice(2), ['start kept'], 'a rollback gives the port back');
    desk.standby();
  } finally { b.close(); }
});

test('the queue survives a restart, and a source that is gone while its events wait is still listed, and says so', () => {
  const b = bench();
  b.sensor.door!.offer('door', opened('k'));
  b.close(true);
  const r = bench(b.dir);
  try {
    r.sensor.from = [{ id: 'roof', problem: 'it has no battery' }];
    assert.deepEqual(r.one.list().sources, [{ id: 'sensor.roof', waiting: 0, problem: 'it has no battery' }, { id: 'sensor.door', waiting: 1, problem: 'no longer set up: it brings nothing new' }]);
    assert.equal(r.one.get(1).key, 'k');
  } finally { r.close(); }
});
