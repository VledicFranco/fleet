import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
