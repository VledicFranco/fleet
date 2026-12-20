// The event door (ADR-020): any component that implements the port brings events, each is kept once, a burst pushes back
// and leaves its mark, decisions are logged without a word anyone outside wrote, and old ones go.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EVENT_LIMITS, EVENT_TURNED_AWAY, type NewFleetEvent, type NewOutsideEvent } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { EventDesk, type EventDoor, type EventOriginInfo, type EventSource } from './index.ts';

/** A source of the test's own: nothing in events/ knows it (AC-4). */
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
  const desk = (sources: EventSource[] = [sensor]) => new EventDesk(hub as unknown as Hub, sources, () => new Date(clock.now));
  const one = desk();
  one.start();
  const close = (keep = false) => { one.stop(); db.close(); if (!keep) fs.rmSync(dir, { recursive: true, force: true }); };
  return { dir, db, hub, log, clock, sensor, desk, one, close };
}
const opened = (key: string, more: Partial<NewOutsideEvent> = {}): NewOutsideEvent => ({ kind: 'door.opened', key, summary: 'PLANTED the door opened', payload: { by: 'PLANTED' }, ...more });
const status = (s: number) => (e: unknown) => e instanceof HttpError && e.status === s;

test('what a component brings waits whole, under its source\'s name and domain, and the log gets its id and source alone', () => {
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

test('the same event twice from a source is kept once, decided or not; the same key from another source is another event', () => {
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
    desk.start();
    assert.equal(next.door!.offer('a', opened('k')), 'kept');
    assert.deepEqual(desk.list().sources, [{ id: 'next.a', waiting: 1 }]);
    desk.stop();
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
    desk.start();
    const got = many.from.flatMap((o) => Array.from({ length: EVENT_LIMITS.waitingPerSource }, (_, i) => many.door!.offer(o.id, opened(`k${i}`))));
    assert.equal(got.filter((x) => x === 'kept').length, EVENT_LIMITS.waiting);
    const { waiting, sources, events } = desk.list({ limit: 9999 });
    assert.deepEqual([waiting, events.length], [EVENT_LIMITS.waiting + 2, EVENT_LIMITS.list]);
    assert.deepEqual(sources.slice(5).map((s) => s.waiting), [1, 1]);
    desk.stop();
  } finally { b.close(); }
});

test('each of the five outcomes is recorded with who and where, and logged with nothing anyone outside wrote', () => {
  const b = bench();
  try {
    const cases = [['ignored'], ['noted'], ['attached', 'workstream:3'], ['started', 'task:12'], ['carded', 'card:7']] as const;
    cases.forEach((_, i) => b.sensor.door!.offer('door', opened(`k${i}`)));
    b.log.length = 0;
    cases.forEach(([outcome, ref], i) => {
      const at = '2027-01-01T00:00:00.000Z';
      assert.deepEqual(b.one.triage(i + 1, { outcome, ref }, 'supervisor'), { id: i + 1, source: 'sensor.door', state: outcome, decided: { by: 'supervisor', at, ...(ref ? { ref } : {}) } });
      assert.deepEqual(b.log[i], { kind: 'audit.event.triage', actor: 'supervisor', data: { event: i + 1, source: 'sensor.door', outcome, ...(ref ? { ref } : {}) } });
      assert.deepEqual(b.one.list({ state: outcome }).events.map((e) => e.id), [i + 1]);
    });
    assert.equal(b.one.list().waiting, 0);
    assert.throws(() => b.one.triage(99, { outcome: 'noted' }, 'human'), status(404));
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
    b.one.stop(); b.one.start(); // what its daily timer does
    assert.throws(() => b.one.get(1), status(404));
    assert.deepEqual([b.one.get(2).state, b.one.get(3).state], ['waiting', 'noted']);
    assert.equal(b.sensor.door!.offer('door', opened('old')), 'kept');
    b.db.outside.prune('', 0);
    assert.deepEqual(b.one.list().events.map((e) => e.key), ['waits', 'old']);
  } finally { b.close(); }
});

test('a hub on standby keeps nothing and decides nothing; the one that replaced it has the same queue', () => {
  const b = bench();
  try {
    b.sensor.door!.offer('door', opened('k'));
    const db = new Db(b.dir);
    const next = new Sensor('sensor', b.sensor.from);
    const other = new EventDesk({ ...b.hub, db } as unknown as Hub, [next]);
    other.start();
    b.hub.handingOver = true;
    assert.equal(b.sensor.door!.offer('door', opened('k2')), 'standby');
    assert.throws(() => b.one.triage(1, { outcome: 'noted' }, 'human'), status(503));
    assert.deepEqual([next.door!.offer('door', opened('k')), next.door!.offer('door', opened('k2'))], ['seen', 'kept']);
    assert.equal(other.list().waiting, 2);
    other.stop();
    db.close();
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
