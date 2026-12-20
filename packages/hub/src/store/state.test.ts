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
    assert.equal(a.update('k', (v) => (v ?? 0) + 1), 3);
    assert.equal(a.update('first', (v) => (v ?? 0) + 1), 1);
    assert.equal(a.update('newer', () => 1), null);
    assert.deepEqual(db.state('a', any).get('newer'), { shape: 'of another release' }, 'an update leaves it too');
    assert.throws(() => a.update('k', () => { throw new Error('no'); }));
    assert.equal(a.update('k', (v) => (v ?? 0) + 1), 4, 'a change that throws changes nothing and blocks nothing');
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
