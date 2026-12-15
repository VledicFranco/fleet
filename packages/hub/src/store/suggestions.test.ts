import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from './index.ts';

test('a suggestion is settled once: a second answer is refused, and only an accepted one goes back to pending', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-sug-'));
  const db = new Db(dir);
  try {
    const s = db.addSuggestion('s1', 'run the tests');
    assert.equal(db.resolveSuggestion(s.id, 'dismissed')!.status, 'dismissed');
    assert.equal(db.resolveSuggestion(s.id, 'accepted'), null, 'a dismissed suggestion is never revived by a late accept');
    assert.equal(db.reopenSuggestion(s.id), null);
    const t = db.addSuggestion('s1', 'again');
    db.resolveSuggestion(t.id, 'accepted');
    assert.equal(db.reopenSuggestion(t.id)!.status, 'pending', 'an undelivered accept goes back');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
