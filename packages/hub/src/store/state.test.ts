import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Db } from './index.ts';

const num = (v: unknown): number => { if (typeof v !== 'number') throw new Error('not a number'); return v; };
const any = (v: unknown): unknown => v;

test('a feature\'s state survives a reopen, apart from other features\'; a value this release cannot read is absent, not deleted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-state-'));
  let db = new Db(dir);
  try {
    db.state('a', num).set('k', 1);
    db.state('a', num).set('k', 2);
    db.state('b', num).set('k', 9);
    db.state('a', num).set('gone', 3);
    db.state('a', num).delete('gone');
    db.state('a', any).set('newer', { shape: 'of another release' });
    db.close();
    db = new Db(dir);
    const a = db.state('a', num);
    assert.deepEqual([...a.all()], [['k', 2]]);
    assert.equal(a.get('newer'), null);
    assert.equal(a.get('gone'), null);
    assert.equal(a.count(), 2);
    assert.deepEqual(db.state('a', any).get('newer'), { shape: 'of another release' }, 'left for the release that wrote it');
    assert.equal(db.state('b', num).get('k'), 9);
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('what is written together is there whole or not at all, and the next writes go on', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-atomic-'));
  const db = new Db(dir);
  try {
    const a = db.state('a', num);
    a.set('k', 1);
    const both = (then: () => void) => db.atomic(() => { a.set('k', 2); const e = db.addEvent({ at: 't', kind: 'x', data: {} }); then(); return e.kind; });
    assert.throws(() => both(() => { throw new Error('no'); }), /^Error: no$/);
    assert.deepEqual([a.get('k'), db.recentEvents().length], [1, 0]);
    assert.equal(both(() => undefined), 'x');
    assert.deepEqual([a.get('k'), db.recentEvents().length], [2, 1]);
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('O-18 AC-4: an event is known by its kind and id; one older than the log goes back to may have been recorded', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-events-'));
  const db = new Db(dir);
  const raw = new DatabaseSync(path.join(dir, 'fleet.db'));
  const [before, day1, day2] = ['2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', '2026-01-03T00:00:00.000Z'];
  try {
    assert.equal(db.mayHold('release.failed', 'one', before), false, 'an empty log');
    db.addEvent({ at: day1, kind: 'release.failed', data: { id: 'one' } });
    db.addEvent({ at: day2, kind: 'x', data: {} });
    assert.deepEqual([db.mayHold('release.failed', 'one', day1), db.mayHold('release.committed', 'one', day1), db.mayHold('release.failed', 'two', before)], [true, false, false]);
    raw.exec('DELETE FROM events WHERE id = 1'); // as addEvent drops the oldest
    assert.deepEqual([db.mayHold('release.failed', 'one', day1), db.mayHold('release.failed', 'two', '2026-01-04T00:00:00.000Z')], [true, false]);
  } finally { raw.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('update changes a value in one step another hub on the file cannot come between; a value it cannot read stays', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-state-'));
  const db = new Db(dir);
  // The other hub of a release, on the same file (ADR-006), told not to wait for the lock.
  const other = new DatabaseSync(path.join(dir, 'fleet.db'));
  other.exec('PRAGMA busy_timeout = 0');
  const write = (v: number) => other.prepare("INSERT INTO feature_state (feature, key, value, updated_at) VALUES ('a', 'k', ?, '') ON CONFLICT(feature, key) DO UPDATE SET value = excluded.value").run(String(v));
  try {
    const a = db.state('a', num);
    assert.equal(a.update('k', (v) => (v ?? 0) + 1), 1);
    assert.equal(a.update('k', (v) => { assert.throws(() => write(9), /locked|busy/, 'the other hub waits until it is done'); return v! + 1; }), 2);
    write(7);
    assert.equal(a.update('k', (v) => v! + 1), 8, 'what the other hub wrote is what it changes');
    assert.throws(() => a.update('k', () => { throw new Error('no'); }), /no/);
    assert.equal(a.get('k'), 8, 'a change that throws changes nothing');
    write(9);
    assert.equal(a.get('k'), 9, 'nor holds the file');
    assert.equal(a.update('k', () => null), null);
    assert.equal(a.count(), 0, 'null deletes it');
    db.state('a', any).set('newer', { shape: 'of another release' });
    assert.equal(a.update('newer', (v) => v), null);
    assert.deepEqual(db.state('a', any).get('newer'), { shape: 'of another release' }, 'left for the release that wrote it');
  } finally { other.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
