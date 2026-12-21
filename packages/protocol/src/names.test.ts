import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileKey, VAULT_NAME, NOTE_OPENING, fleetNote, quotedInNote } from './names.ts';
import { SessionInfo, SpawnParams, VaultEntry } from './index.ts';

test('a vault or profile name: a letter first, then letters, digits, _ . -, at most 64', () => {
  for (const ok of ['a', 'GITHUB_TOKEN', 'gmail.work', 'whatsapp-main', 'x'.repeat(64), 'console', 'nullable', 'com10x', 'a.b']) assert.ok(VAULT_NAME.test(ok), ok);
  for (const bad of ['', '1abc', '_x', 'has space', 'a/b', '..', 'x'.repeat(65), 'a\nb', 'ñ', 'CON', 'nul', 'Com1', 'lpt9.txt', 'aux.', 'name.']) assert.ok(!VAULT_NAME.test(bad), JSON.stringify(bad));
});

test('a vault entry carries no value, and a session names its secrets and its browser', () => {
  assert.equal(VaultEntry.safeParse({ name: 'K', note: '', agents: true, updatedAt: 't', value: 'v' }).success, true);
  assert.equal('value' in VaultEntry.parse({ name: 'K', note: '', agents: true, updatedAt: 't', value: 'v' }), false, 'a value is dropped');
  const base = { id: 's', nodeId: 'n', accountId: 'a', name: 'w', cwd: '/x', role: 'worker', state: 'idle', createdAt: '', updatedAt: '', cols: 80, rows: 24, autoRotate: false, grant: 'observe' };
  assert.equal(SessionInfo.safeParse({ ...base, browser: { profile: 'whatsapp' }, secrets: ['K'] }).success, true);
  assert.equal(SessionInfo.safeParse({ ...base, browser: { profile: null } }).success, true, 'isolated');
  assert.equal(SessionInfo.safeParse({ ...base, browser: { profile: '../etc' } }).success, false, 'a profile name is a name, not a path');
  assert.equal(SpawnParams.safeParse({ accountId: 'a', cwd: '/x', vault: { token: 't', names: [] } }).success, false, 'a grant names at least one secret');
});

test("a spawn's id goes from SpawnParams to the session's SessionInfo, kept as sent; an empty or overlong one is refused", () => {
  const base = { id: 's', nodeId: 'n', accountId: 'a', name: 'w', cwd: '/x', role: 'worker', state: 'idle', createdAt: '', updatedAt: '', cols: 80, rows: 24, autoRotate: false, grant: 'observe' };
  assert.equal(SessionInfo.parse({ ...base, spawnId: 'sp-1' }).spawnId, 'sp-1', 'not dropped on the way to the hub');
  assert.equal(SpawnParams.parse({ accountId: 'a', cwd: '/x', spawnId: 'sp-1' }).spawnId, 'sp-1');
  for (const bad of ['', 'x'.repeat(65)]) {
    assert.equal(SpawnParams.safeParse({ accountId: 'a', cwd: '/x', spawnId: bad }).success, false, JSON.stringify(bad));
    assert.equal(SessionInfo.safeParse({ ...base, spawnId: bad }).success, false, JSON.stringify(bad));
  }
});

test('a profile key: case folded and a trailing dot dropped, so a name and its folder are one on every system', () => {
  assert.equal(profileKey('Work'), 'work');
  assert.equal(profileKey('work'), 'work');
  assert.equal(profileKey('Gmail.Work.'), 'gmail.work');
  assert.equal(profileKey('WhatsApp-Main'), 'whatsapp-main');
  for (const n of ['Work', 'GMAIL.x', 'a_B-c']) assert.ok(VAULT_NAME.test(profileKey(n)), 'a valid name keys to a valid name');
});

test('a note starts with the mark, or holds its opening behind keys typed in front of it; words that name [Fleet] are not one', () => {
  assert.equal(fleetNote('[Fleet] anything'), 'anything');
  assert.equal(fleetNote(`ab${NOTE_OPENING}, not the owner`), 'This is Fleet itself, not the owner');
  assert.equal(fleetNote('what is [Fleet] ?'), null);
  assert.equal(fleetNote('see [Fleet] This is not'), null);
  assert.equal(fleetNote(''), null);
});

test('a note quotes words so that no file they name is attached: an @ that starts a word goes as \\@, an address stays', () => {
  assert.equal(quotedInNote('@docs/x.md and see @y, mail a@b or @ alone'), '\\@docs/x.md and see \\@y, mail a@b or @ alone');
  assert.equal(quotedInNote('line\n@z'), 'line\n\\@z');
});
