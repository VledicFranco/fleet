// The owner's schedules as outside events (E-3 AC-1): each planned time once, whatever the hub went through meanwhile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TimePlace } from '@fleet/protocol';
import { at, bench } from './bench.testkit.ts';
import { ClockSource } from './index.ts';

const clockBench = (start: string) => bench(start, (file, db, now) => new ClockSource(file, db, now));
const zoned = (...schedules: object[]) => ({ timeZone: 'Etc/UTC', schedules });

test('E-3 AC-1: a schedule that came due while the hub was down emits its event once after the restart, and never again', () => {
  const b = clockBench('2027-01-01T08:00Z');
  try {
    b.write(zoned({ id: 'call', summary: 'Call the bank', time: '09:00', date: '2027-01-01', domain: 'home' }));
    b.hub().desk.serve();
    assert.deepEqual(b.events(), [], 'not before its time');
    b.down();
    b.clock.now = at('2027-01-01T11:30Z');
    b.up();
    const [e, ...more] = b.events();
    assert.deepEqual(more, []);
    assert.deepEqual({ source: e.source, kind: e.kind, domain: e.domain, at: e.at, receivedAt: e.receivedAt, summary: e.summary, payload: e.payload }, {
      source: 'clock.call', kind: 'schedule.due', domain: 'home', at: '2027-01-01T09:00:00.000Z', receivedAt: '2027-01-01T11:30:00.000Z', summary: 'Call the bank',
      payload: { planned: '2027-01-01 09:00', timeZone: 'Etc/UTC', missedBefore: 0 },
    });
    b.hub().source.tick();
    b.down();
    b.clock.now = at('2027-02-01T00:00Z');
    b.up();
    assert.equal(b.events().length, 1);
    assert.deepEqual(b.log.map((l) => [l.kind, l.data]), [['event.kept', { event: 1, source: 'clock.call' }]], 'the log has none of its words');
  } finally { b.end(); }
});

test('E-3 AC-1: a schedule emits when its time arrives while the hub runs, each repeat once', () => {
  const b = clockBench('2027-01-01T08:00Z');
  try {
    b.write(zoned({ id: 'plants', summary: 'Water the plants', time: '09:00' }));
    b.hub().desk.serve();
    for (const now of ['2027-01-01T08:59:59Z', '2027-01-01T09:00Z', '2027-01-01T09:00:15Z', '2027-01-02T08:59Z', '2027-01-02T09:00:10Z']) { b.clock.now = at(now); b.hub().source.tick(); }
    assert.deepEqual(b.events().map((e) => e.at), ['2027-01-01T09:00:00.000Z', '2027-01-02T09:00:00.000Z']);
  } finally { b.end(); }
});

test('E-3 AC-1: several repeats missed are one event, the last one\'s, which says how many came before it', () => {
  const b = clockBench('2027-01-01T10:00Z');
  try {
    b.write(zoned({ id: 'plants', summary: 'Water the plants', time: '09:00' }));
    b.hub().desk.serve();
    b.down();
    b.clock.now = at('2027-01-05T12:00Z');
    b.up();
    assert.deepEqual(b.events().map((e) => [e.at, e.payload?.missedBefore]), [['2027-01-05T09:00:00.000Z', 3]]);
    b.clock.now = at('2027-01-06T09:00Z');
    b.hub().source.tick();
    assert.deepEqual(b.events().map((e) => e.payload?.missedBefore), [3, 0], 'and then as before');
  } finally { b.end(); }
});

test('E-3 AC-1: a hub that ends between bringing an event and writing that down does not bring it twice', () => {
  const b = clockBench('2027-01-01T08:00Z');
  try {
    b.write(zoned({ id: 'plants', summary: 'Water the plants', time: '09:00' }));
    b.hub().desk.serve();
    const before = b.hub().db.state('clock.schedules', (v) => v).get('plants');
    b.clock.now = at('2027-01-01T09:00Z');
    b.hub().source.tick();
    b.hub().db.state('clock.schedules', (v) => v).set('plants', before); // what the file held had it ended there
    b.down();
    b.up();
    assert.equal(b.events().length, 1);
  } finally { b.end(); }
});

test('E-3 AC-1: one written while the hub was down is brought all the same; one whose date had passed when it was written never is, and says so', () => {
  const b = clockBench('2027-01-01T08:55Z');
  try {
    b.write(zoned({ id: 'soon', summary: 'Now', time: '09:00', date: '2027-01-01' }, { id: 'typo', summary: 'Last year', time: '09:00', date: '2026-01-02' }, { id: 'daily', summary: 'Every day', time: '08:00' }));
    b.clock.now = at('2027-01-01T09:05Z');
    b.up();
    assert.deepEqual(b.events().map((e) => e.source), ['clock.soon']);
    assert.deepEqual(b.hub().desk.list().sources.map((s) => [s.id, s.problem]), [['clock.soon', undefined], ['clock.typo', 'its date had passed when it was written: it never comes'], ['clock.daily', undefined]]);
  } finally { b.end(); }
});

test('an edit needs no restart: new times count from the edit, other words change nothing, and a mistake holds what is due until it is right', (t) => {
  t.mock.method(console, 'error', () => {});
  const b = clockBench('2027-01-01T08:00Z');
  const edit = (now: string, v: unknown) => { b.clock.now = at(now); b.write(v); b.hub().source.tick(); };
  try {
    edit('2027-01-01T08:00Z', zoned({ id: 'plants', summary: 'Water', time: '09:00' }));
    b.hub().desk.serve();
    edit('2027-01-01T10:00Z', zoned({ id: 'plants', summary: 'Water them all', time: '09:00' }));
    assert.deepEqual(b.events().map((e) => e.summary), ['Water them all']);
    edit('2027-01-01T11:00Z', zoned({ id: 'plants', summary: 'Water', time: '10:30' }));
    assert.equal(b.events().length, 1, 'half past ten was over when it was written');
    edit('2027-01-02T10:00Z', '{ "timeZone": "Etc/UTC",\n  "schedules": [{ "id": "plants", "summary": "Water", "time": "25:00" }] }');
    b.clock.now = at('2027-01-02T11:00Z');
    b.hub().source.tick();
    assert.equal(b.events().length, 1);
    assert.deepEqual(b.hub().desk.list({ limit: 0 }).sources.find((s) => s.id === 'clock.file')?.problem, 'time-place.json:2: schedules[0].time: a time is written 09:00, from 00:00 to 23:59');
    assert.deepEqual(b.hub().desk.brings(), [], 'V-17: nobody waits for the mistake itself');
    b.remove();
    b.hub().source.tick();
    edit('2027-01-02T11:01Z', zoned({ id: 'plants', summary: 'Water', time: '10:30' }));
    assert.deepEqual(b.events().map((e) => e.at), ['2027-01-01T09:00:00.000Z', '2027-01-02T10:30:00.000Z']);
  } finally { b.end(); }
});

test('E-3 AC-1: a computer clock that ran ahead and was set right silences no schedule, also across a restart, and brings none twice', () => {
  const b = clockBench('2027-01-01T08:00Z');
  try {
    b.write(zoned({ id: 'plants', summary: 'Water', time: '09:00' }));
    b.hub().desk.serve();
    b.clock.now = at('2027-01-03T12:00Z'); // two days ahead
    b.hub().source.tick();
    b.clock.now = at('2027-01-01T12:00Z');
    b.down();
    b.up();
    for (const now of ['2027-01-02T09:00Z', '2027-01-03T09:00Z', '2027-01-04T09:00Z']) { b.clock.now = at(now); b.hub().source.tick(); }
    assert.deepEqual(b.events().map((e) => e.at.slice(0, 10)).sort(), ['2027-01-02', '2027-01-03', '2027-01-04'], 'the third was brought early, and is not again');
  } finally { b.end(); }
});

test('new times written before the old one was brought: that one never comes, and the source says so until its next event', () => {
  const b = clockBench('2027-01-01T08:00Z');
  const problem = () => b.hub().desk.list({ limit: 0 }).sources[0].problem;
  try {
    b.write(zoned({ id: 'plants', summary: 'Water', time: '09:00' }));
    b.hub().desk.serve();
    b.down();
    b.clock.now = at('2027-01-01T10:00Z');
    b.write(zoned({ id: 'plants', summary: 'Water', time: '09:30' }));
    b.up();
    assert.deepEqual([b.events().length, problem()], [0, 'it was changed before its time of 2027-01-01 09:00 was brought: that one never comes']);
    b.clock.now = at('2027-01-02T09:30Z');
    b.hub().source.tick();
    assert.deepEqual([b.events().length, problem()], [1, undefined]);
  } finally { b.end(); }
});

test('while too many wait, a time that came is not lost: it is brought once there is room', () => {
  const b = clockBench('2027-01-01T08:00Z');
  try {
    b.write(zoned({ id: 'plants', summary: 'Water', time: '09:00' }));
    b.hub().desk.serve();
    const store = b.hub().db.outside;
    for (let i = 0; i < 100; i++) store.add({ source: 'clock.plants', key: `k${i}`, kind: 'x', at: '', receivedAt: '', summary: '', payload: null, payloadBytes: 0 });
    b.clock.now = at('2027-01-01T09:00Z');
    b.hub().source.tick();
    assert.ok(!store.has('clock.plants', '2027-01-01T09:00:00.000Z'));
    b.hub().desk.triage(1, { outcome: 'ignored' }, 'human');
    b.hub().source.tick();
    assert.ok(store.has('clock.plants', '2027-01-01T09:00:00.000Z'));
  } finally { b.end(); }
});

test('the example is a right file, and what is wrong in one is refused', () => {
  const example = JSON.parse(fs.readFileSync(new URL('../../time-place.example.json', import.meta.url), 'utf8'));
  assert.equal(TimePlace.parse(example).schedules.length, 3);
  const s = { id: 'a', summary: 'x', time: '09:00' }, w = { source: 'open-meteo', latitude: 0, longitude: 0 };
  for (const bad of [
    { schedules: [] }, { timeZone: 'Nowhere/None' }, zoned(s, s), zoned({ ...s, date: '2027-02-30' }), zoned({ ...s, date: '2027-02-01', weekdays: ['mon'] }), zoned({ ...s, every: 'day' }),
    { timeZone: 'Etc/UTC', weather: { ...w, thresholds: [] } }, { timeZone: 'Etc/UTC', weather: { ...w, thresholds: [{ id: 'a', measure: 'gusts', above: 1, below: 0 }] } },
    { timeZone: 'Etc/UTC', weather: { ...w, source: undefined, thresholds: [{ id: 'a', measure: 'gusts', above: 1 }] } },
  ]) assert.equal(TimePlace.safeParse(bad).success, false, JSON.stringify(bad));
});
