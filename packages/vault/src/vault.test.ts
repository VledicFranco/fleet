import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { open, seal, Vault, VaultRefused, type Refusal } from './index.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-vault-'));
const key = () => crypto.randomBytes(32);
const refused = (reason: Refusal) => (e: unknown) => e instanceof VaultRefused && e.reason === reason;
const SECRET = 'ghp_known-test-value-1234567890';

test('a secret goes in and comes back; a list carries names, notes and flags, never a value', () => {
  const dir = tmp();
  const v = new Vault(dir, key());
  try {
    const e = v.put('GITHUB_TOKEN', SECRET, { note: 'for gh', agents: false });
    assert.deepEqual({ ...e, updatedAt: '' }, { name: 'GITHUB_TOKEN', note: 'for gh', agents: false, updatedAt: '' });
    v.put('gmail.work', 'p4ss');
    assert.equal(v.get('GITHUB_TOKEN'), SECRET);
    assert.equal(v.get('nope'), null);
    const list = v.list();
    assert.deepEqual(list.map((x) => [x.name, x.note, x.agents]), [['GITHUB_TOKEN', 'for gh', false], ['gmail.work', '', true]]);
    assert.ok(!JSON.stringify(list).includes(SECRET), 'a list holds no value');
    for (const f of fs.readdirSync(dir)) assert.ok(!fs.readFileSync(path.join(dir, f)).includes(SECRET), `${f} holds no value in the clear`);
    v.put('GITHUB_TOKEN', 'ghp_rotated');
    assert.deepEqual([v.get('GITHUB_TOKEN'), v.entry('GITHUB_TOKEN')?.note, v.entry('GITHUB_TOKEN')?.agents], ['ghp_rotated', 'for gh', false], 'a replace keeps the note and flag it was not given');
    assert.equal(v.delete('GITHUB_TOKEN'), true);
    assert.equal(v.delete('GITHUB_TOKEN'), false);
    assert.equal(v.get('GITHUB_TOKEN'), null);
  } finally { v.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('refused: a bad name, an empty value, a Claude credential (P-3)', () => {
  const dir = tmp();
  const v = new Vault(dir, key());
  try {
    assert.throws(() => v.put('../x', 'v'), refused('bad_name'));
    assert.throws(() => v.put('1abc', 'v'), refused('bad_name'));
    assert.throws(() => v.put('K', ''), refused('empty'));
    assert.throws(() => v.put('K', 'sk-ant-oat01-abc'), refused('claude_credential'));
    assert.throws(() => v.put('K', '  sk-ant-api03-abc'), refused('claude_credential'));
    assert.deepEqual(v.list(), []);
  } finally { v.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('tampering fails closed: a changed ciphertext, nonce or name, or the wrong key, never gives a value', () => {
  const k = key();
  const s = seal(k, 'K', SECRET);
  assert.equal(open(k, 'K', s.nonce, s.ct), SECRET);
  const flipped = Buffer.from(s.ct); flipped[0] ^= 1;
  assert.throws(() => open(k, 'K', s.nonce, flipped), refused('tampered'));
  const tag = Buffer.from(s.ct); tag[tag.length - 1] ^= 1;
  assert.throws(() => open(k, 'K', s.nonce, tag), refused('tampered'));
  const nonce = Buffer.from(s.nonce); nonce[0] ^= 1;
  assert.throws(() => open(k, 'K', nonce, s.ct), refused('tampered'));
  assert.throws(() => open(k, 'L', s.nonce, s.ct), refused('tampered'), 'the name is bound as additional data');
  assert.throws(() => open(key(), 'K', s.nonce, s.ct), refused('tampered'));
  assert.throws(() => open(k, 'K', s.nonce, s.ct.subarray(0, 4)), refused('tampered'));
  try { open(k, 'K', s.nonce, flipped); } catch (e) { assert.ok(!String((e as Error).message).includes(SECRET)); }

  // In the file: a record swapped under another name, or edited, does not open.
  const dir = tmp();
  const v = new Vault(dir, k);
  try {
    v.put('A', SECRET);
    v.put('B', 'other');
    const raw = new DatabaseSync(path.join(dir, 'vault.db'));
    raw.exec("UPDATE secrets SET nonce = (SELECT nonce FROM secrets WHERE name = 'A'), ct = (SELECT ct FROM secrets WHERE name = 'A') WHERE name = 'B'");
    raw.exec("UPDATE secrets SET ct = zeroblob(length(ct)) WHERE name = 'A'");
    raw.close();
    assert.throws(() => v.get('B'), refused('tampered'), 'A\'s ciphertext moved under B');
    assert.throws(() => v.get('A'), refused('tampered'));
  } finally { v.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the agents flag is sealed with the value: flipped in the file, the list shows it tampered, get() fails closed, a replace keeps the sealed flag', () => {
  const k = key();
  const s = seal(k, 'K', SECRET, false);
  assert.equal(open(k, 'K', s.nonce, s.ct, false), SECRET);
  assert.throws(() => open(k, 'K', s.nonce, s.ct, true), refused('tampered'));
  assert.throws(() => open(k, 'K', s.nonce, s.ct), refused('tampered'), 'a name alone is not the same additional data');

  const dir = tmp();
  const v = new Vault(dir, k);
  try {
    v.put('CLOSED', SECRET, { agents: false });
    v.put('OPEN', 'other');
    const raw = new DatabaseSync(path.join(dir, 'vault.db'));
    raw.exec("UPDATE secrets SET agents = 1 WHERE name = 'CLOSED'");
    raw.exec("UPDATE secrets SET agents = 0 WHERE name = 'OPEN'");
    raw.close();
    // The list shows the flip: each row tampered, with the flag sealed with its value, never the file's.
    assert.deepEqual(v.list().map((x) => [x.name, x.agents, x.tampered]), [['CLOSED', false, true], ['OPEN', true, true]]);
    assert.deepEqual([v.entry('CLOSED')?.agents, v.entry('CLOSED')?.tampered], [false, true]);
    assert.throws(() => v.get('CLOSED'), refused('tampered'), 'opened to agents by editing the file: no value');
    assert.throws(() => v.get('OPEN'), refused('tampered'));
    // A replace that does not set the flag starts from the sealed one: the flipped flag is not kept.
    v.put('CLOSED', 'new-value');
    assert.deepEqual([v.entry('CLOSED')?.agents, v.entry('CLOSED')?.tampered, v.get('CLOSED')], [false, undefined, 'new-value']);
    v.put('OPEN', 'other-2');
    assert.equal(v.entry('OPEN')?.agents, true, 'closed in the file, it stays open as sealed');
    // A row whose value does not open under either flag: tampered and closed to agents.
    const raw2 = new DatabaseSync(path.join(dir, 'vault.db'));
    raw2.exec("UPDATE secrets SET ct = zeroblob(length(ct)) WHERE name = 'OPEN'");
    raw2.close();
    assert.deepEqual([v.entry('OPEN')?.agents, v.entry('OPEN')?.tampered], [false, true]);
    // The owner's replace seals the value again under the flag it sets.
    v.put('CLOSED', SECRET, { agents: false });
    assert.equal(v.get('CLOSED'), SECRET);
    v.put('CLOSED', SECRET, { agents: true });
    assert.equal(v.get('CLOSED'), SECRET);
  } finally { v.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a vault opened with another key is refused before anything is written under it', () => {
  const dir = tmp();
  try {
    const v = new Vault(dir, key());
    v.put('K', SECRET);
    v.close();
    assert.throws(() => new Vault(dir, key()), refused('wrong_key'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('two writes of the same value use two nonces and two ciphertexts', () => {
  const k = key();
  const a = seal(k, 'K', SECRET), b = seal(k, 'K', SECRET);
  assert.equal(a.nonce.length, 12);
  assert.ok(!a.nonce.equals(b.nonce) && !a.ct.equals(b.ct));
  const dir = tmp();
  const v = new Vault(dir, k);
  try {
    const raw = new DatabaseSync(path.join(dir, 'vault.db'));
    const nonceOf = () => Buffer.from((raw.prepare("SELECT nonce FROM secrets WHERE name = 'K'").get() as { nonce: Uint8Array }).nonce);
    v.put('K', SECRET);
    const first = nonceOf();
    v.put('K', SECRET);
    assert.ok(!first.equals(nonceOf()), 'a rewrite takes a fresh nonce');
    raw.close();
  } finally { v.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
