import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from './index.ts';

test('a suggestion is settled once: accepting goes through sending; a settled one is never revived; a restart settles a sending one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-sug-'));
  let db = new Db(dir);
  try {
    const s = db.addSuggestion('s1', 'run the tests');
    assert.equal(db.resolveSuggestion(s.id, 'dismissed')!.status, 'dismissed');
    assert.equal(db.claimSuggestion(s.id), null, 'a dismissed suggestion is never revived by a late accept');
    assert.equal(db.resolveSuggestion(s.id, 'accepted'), null);
    const t = db.addSuggestion('s1', 'again');
    assert.equal(db.resolveSuggestion(t.id, 'accepted'), null, 'accepted only after sending');
    assert.equal(db.claimSuggestion(t.id)!.status, 'sending');
    assert.equal(db.claimSuggestion(t.id), null, 'one claim');
    assert.equal(db.resolveSuggestion(t.id, 'dismissed'), null, 'not dismissed while sending');
    assert.equal(db.reopenSuggestion(t.id)!.status, 'pending', 'surely not delivered: pending again');
    db.claimSuggestion(t.id);
    assert.deepEqual(db.pendingSuggestions().map((x) => x.status), ['sending'], 'a sending one is still listed');
    db.close();
    db = new Db(dir);
    assert.equal(db.suggestion(t.id)!.status, 'accepted', 'after a restart mid-delivery it counts as accepted');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
