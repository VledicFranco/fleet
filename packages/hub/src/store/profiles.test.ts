// Whether a session ever had a browser profile (E-5): a record alone does not say so, for the owner's switch makes one too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ProfileStore } from './profiles.ts';

test('E-5 AC-1: a browser the switch put on record is not one a session used; a row from before, or an older hub\'s, is', () => {
  const db = new DatabaseSync(':memory:');
  // The table and the write of the release before, which run beside this one while a release goes out or back (ADR-006).
  db.exec('CREATE TABLE browser_profiles (node_id TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL, agents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, PRIMARY KEY (node_id, key))');
  const older = (key: string) => db.prepare('INSERT INTO browser_profiles (node_id, key, name, agents, created_at) VALUES (?, ?, ?, 0, ?) ON CONFLICT(node_id, key) DO NOTHING').run('n1', key, key, 't');
  older('mail');
  const p = new ProfileStore(db);
  older('chat');
  p.setAgents('n1', 'bank', 'Bank', true);
  assert.deepEqual(p.all().map((r) => [r.name, r.used, r.agents]), [['Bank', false, true], ['chat', true, false], ['mail', true, false]]);
  p.setAgents('n1', 'mail', 'mail', true);
  p.ensure('n1', 'bank', 'bank');
  assert.deepEqual([p.get('n1', 'bank'), p.get('n1', 'mail')].map((r) => [r!.name, r!.used, r!.agents]), [['Bank', true, true], ['mail', true, true]]);
  db.close();
});
