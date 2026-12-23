// The parts of a backup, on plain folders (no cluster): a copy of databases that are being written is whole, the vault's
// key is never in it, one that is not whole is never called a backup, and nothing is removed but what Fleet made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { LIST, filesIn, listed, stage, swap } from './backup-in-pod.mjs';
import { KEEP, backupFolder, keepLast, onlyMine, prove, take } from './backup.mjs';
import { ROOT } from './kube.mjs';
import { backupFirst, release } from './prod.mjs';
import { readKey, restore } from './restore.mjs';

const RELEASE = 'a'.repeat(40);
const KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => 200 - i));
const put = (dir, file, bytes) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), bytes); };
const names = (dir) => filesIn(dir).map((f) => f.file).sort();

/** A folder for one test, removed after it, once the databases left open in it are closed. */
const open = [];
function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-backup-test-'));
  t.after(() => { for (const db of open.splice(0)) db.close(); });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

/** A hub's data folder as a running hub keeps it: its databases open, their last rows only in the -wal. */
function hubData(dir) {
  const data = path.join(dir, 'data');
  fs.mkdirSync(data);
  for (const [name, table] of [['fleet.db', 'events'], ['memory.db', 'episodes'], ['vault.db', 'secrets'], ['later.state', 'things']]) {
    const db = new DatabaseSync(path.join(data, name));
    open.push(db);
    db.exec(`PRAGMA journal_mode = WAL; CREATE TABLE ${table} (id INTEGER PRIMARY KEY, text TEXT); INSERT INTO ${table} (text) VALUES ('one'), ('two')`);
  }
  put(data, 'secrets.json', '{"nodeToken":"stand-in"}');
  put(data, 'persona.json', '{}');
  put(data, 'lysica/media/0123456789abcdef.png', 'a picture');
  put(data, 'models/embedding.bin', 'large, and downloaded again');
  put(data, 'vault.key', KEY);
  return data;
}
const fetchOf = (data) => (dir) => ({ release: RELEASE, ...stage(data, dir) });
const takeOf = (data, folder, say = () => {}) => take({ from: 'fleet-prod', folder, fetch: fetchOf(data), say });

test('a copy taken while another process writes opens, with every transaction whole and all that was written before it', async (t) => {
  const dir = scratch(t), data = path.join(dir, 'data'), file = path.join(data, 'fleet.db');
  fs.mkdirSync(data);
  const writer = spawn(process.execPath, ['--input-type=module', '-e', `
    import { DatabaseSync } from 'node:sqlite';
    const db = new DatabaseSync(process.argv[1]), text = 'x'.repeat(3000);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; CREATE TABLE one (n INTEGER PRIMARY KEY, t TEXT); CREATE TABLE two (n INTEGER PRIMARY KEY, t TEXT)');
    for (let n = 1; ; n++) {
      db.exec('BEGIN IMMEDIATE'); db.prepare('INSERT INTO one VALUES (?, ?)').run(n, text); db.prepare('INSERT INTO two VALUES (?, ?)').run(n, text); db.exec('COMMIT');
      if (n === 20) console.log('writing');
    }`, file], { stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    await once(writer.stdout, 'data');
    for (let i = 0; i < 6; i++) {
      const live = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
      const before = live.prepare('SELECT count(*) AS n FROM one').get().n;
      live.close();
      const out = path.join(dir, `copy-${i}`), list = { release: RELEASE, ...stage(data, out) };
      await prove(out, list);
      const { one, two } = list.databases['hub/fleet.db'];
      assert.equal(one, two, 'a transaction is in it whole or not at all');
      assert.ok(one >= before, `${one} rows, and ${before} were written before the copy began`);
      assert.deepEqual(names(out), ['hub/fleet.db'], 'nothing of the -wal is needed beside it');
    }
    assert.equal(writer.exitCode, null, 'the writer was never stopped by it');
  } finally { writer.kill(); await once(writer, 'exit'); }
});

test('a backup has every database by its content, and every small file; never the vault\'s key, under any name', async (t) => {
  const dir = scratch(t), data = hubData(dir), said = [];
  put(data, 'vault.key.77.ab.tmp', KEY);
  put(data, 'vault.key.old', 'the key before this one');
  put(data, 'old/copy.bin', Buffer.concat([Buffer.from('x'), KEY]));
  put(data, 'old/note.txt', `keep: ${KEY.toString('base64')}\n`);
  put(data, 'unknown.json', '{}');
  const made = await takeOf(data, path.join(dir, 'to'), (line) => said.push(line));
  assert.deepEqual(names(made), ['READ-ME.txt', LIST, 'hub/fleet.db', 'hub/later.state', 'hub/lysica/media/0123456789abcdef.png', 'hub/memory.db', 'hub/persona.json', 'hub/secrets.json', 'hub/unknown.json', 'hub/vault.db'].sort());
  const list = JSON.parse(fs.readFileSync(path.join(made, LIST), 'utf8'));
  assert.deepEqual(list.leftOut, ['models/', 'old/copy.bin', 'old/note.txt', 'vault.key', 'vault.key.77.ab.tmp', 'vault.key.old']);
  assert.deepEqual([list.release, list.from, list.databases['hub/later.state']], [RELEASE, 'fleet-prod', { things: 2 }]);
  for (const f of names(made)) for (const k of [KEY, KEY.toString('base64')]) assert.ok(!fs.readFileSync(path.join(made, f)).includes(k), f);
  for (const text of [said.join('\n'), fs.readFileSync(path.join(made, 'READ-ME.txt'), 'utf8')]) {
    assert.match(text, /not in it/i);
    assert.match(text, /\/data\/hub\/vault\.key/, 'it says where the key is');
    assert.match(text, /tokens/, 'and that it holds secrets');
    assert.doesNotMatch(text, /stand-in/);
  }
  assert.match(said.join('\n'), /old\/copy\.bin/, 'what else was left out is said');
});

test('a copy that is not whole, or does not open, is no backup: it is removed, and the ones before it stay', async (t) => {
  const dir = scratch(t), data = hubData(dir), to = path.join(dir, 'to');
  const cut = gzipSync(Buffer.from('a dump of the datastore'.repeat(500))).subarray(0, 60);
  const spoil = {
    'fleet.db is not what was copied': (d) => fs.appendFileSync(path.join(d, 'hub/fleet.db'), 'x'),
    'persona.json is missing': (d) => fs.rmSync(path.join(d, 'hub/persona.json')),
    'stray does not belong there': (d) => put(d, 'hub/stray', ''),
    "the vault's key in it": (d, l) => { put(d, 'hub/vault.key', KEY); l.files.push(listed(d, 'hub/vault.key')); },
    'which release': (_d, l) => { l.release = null; },
    'no fleet.db': (_d, l) => { delete l.databases['hub/fleet.db']; },
    'other rows': (_d, l) => { l.databases['hub/memory.db'].episodes = 3; },
    'mongo.archive.gz does not open': (d, l) => { put(d, 'mongo.archive.gz', cut); l.files.push(listed(d, 'mongo.archive.gz')); },
    'fleet.db does not open': (d, l) => {
      const f = path.join(d, 'hub/fleet.db'), bytes = fs.readFileSync(f);
      fs.writeFileSync(f, bytes.fill(0x5a, 4096));
      l.files = l.files.map((x) => (x.path === 'hub/fleet.db' ? listed(d, x.path) : x));
    },
    'the pod is gone': () => { throw new Error('the pod is gone'); },
  };
  for (const [why, harm] of Object.entries(spoil)) {
    const fetch = (d) => { const l = fetchOf(data)(d); harm(d, l); return l; };
    await assert.rejects(take({ from: 'fleet-prod', folder: to, fetch, say: () => assert.fail('it says nothing of a backup') }), (e) => e.message.includes(why), why);
    assert.deepEqual(fs.readdirSync(to), [], why);
  }
  put(to, 'keep/me', '');
  await take({ from: 'fleet-prod', folder: to, fetch: fetchOf(data), say: () => {} });
  assert.equal(fs.readdirSync(to).length, 2);
});

test('the last seven of the same Fleet are kept, and only a folder Fleet can show it made is ever removed', (t) => {
  const dir = scratch(t);
  const made = (day, { from = 'fleet-prod', more, name = `fleet-backup-202601${String(day).padStart(2, '0')}T000000Z`, list = {} } = {}) => {
    put(dir, `${name}/hub/fleet.db`, 'x');
    if (more) put(dir, `${name}/${more}`, 'mine');
    if (list) put(dir, `${name}/${LIST}`, JSON.stringify({ kind: 'fleet-backup', name, from, files: [{ path: 'hub/fleet.db' }], ...list }));
    return name;
  };
  const kept = [
    made(1, { more: 'vault-key-note.txt' }), made(2, { list: null }), made(3, { from: 'fleet-env-x' }), made(4, { list: { kind: 'other' } }),
    made(5, { list: { name: 'fleet-backup-20250101T000000Z' } }), made(0, { name: 'fleet-backup-old' }), made(0, { name: 'photos' }),
  ];
  const old = [made(6), made(7)];
  const last = Array.from({ length: KEEP }, (_, i) => made(10 + i));
  const { removed, leftAlone } = keepLast(dir, 'fleet-prod', last.at(-1));
  assert.deepEqual(removed, old);
  assert.deepEqual(fs.readdirSync(dir).sort(), [...kept, ...last].sort());
  assert.deepEqual(leftAlone, [kept[0], kept[1], kept[3], kept[4]], 'and it names what it left for the owner to remove');
  // One that is in use takes nothing from the new one.
  const busy = made(8), rm = t.mock.method(fs, 'rmSync', () => { throw new Error('EBUSY'); });
  assert.deepEqual(keepLast(dir, 'fleet-prod', last.at(-1)), { removed: [], leftAlone: [...leftAlone, busy] });
  rm.mock.restore();
  assert.deepEqual(keepLast(dir, 'fleet-prod', last.at(-1)).removed, [busy]);
  // A clock set back: the one just made is the oldest by its name, and stays.
  const just = made(8);
  assert.deepEqual(keepLast(dir, 'fleet-prod', just).removed, []);
  // A link with a backup's name: what it leads to is somebody's.
  const far = scratch(t), name = made(9);
  fs.renameSync(path.join(dir, name), path.join(far, name));
  fs.symlinkSync(path.join(far, name), path.join(dir, name), 'junction');
  assert.deepEqual(keepLast(dir, 'fleet-prod', last.at(-1)).removed, [just]);
  assert.ok(fs.existsSync(path.join(dir, name, 'hub/fleet.db')) && fs.existsSync(path.join(far, name, 'hub/fleet.db')));
});

test('a backup is its user\'s alone to open', async (t) => {
  const dir = scratch(t), made = await takeOf(hubData(dir), path.join(dir, 'to'));
  for (const f of ['', ...names(made)]) {
    const at = path.join(made, f);
    if (process.platform !== 'win32') { assert.equal(fs.statSync(at).mode & 0o077, 0, at); continue; }
    const rights = execFileSync(path.join(process.env.SystemRoot, 'System32/icacls.exe'), [at], { encoding: 'utf8' }).replace(at, '').split(/\r?\n\r?\n/)[0].trim().split(/\r?\n/);
    assert.equal(rights.length, 1, `${f}: ${rights.join('; ')}`);
    assert.match(rights[0], new RegExp(`\\\\${os.userInfo().username}:`, 'i'));
  }
  assert.equal(onlyMine(made), true);
});

test('the folder is the one named, else FLEET_BACKUP_DIR; with neither it says what to set, and never one inside a git repository', (t) => {
  const dir = scratch(t), env = { FLEET_BACKUP_DIR: path.join(dir, 'set') };
  assert.equal(backupFolder(path.join(dir, 'named'), env), path.join(dir, 'named'));
  assert.equal(backupFolder(undefined, env), path.join(dir, 'set'));
  assert.throws(() => backupFolder(undefined, {}), /FLEET_BACKUP_DIR.*Nothing was copied/);
  assert.throws(() => backupFolder('here', {}), /whole path/);
  assert.deepEqual(fs.readdirSync(dir), [], 'asking makes nothing');
  put(dir, 'repo/.git', 'gitdir: a worktree has a file here');
  for (const inside of ['repo', 'repo/not/there']) assert.throws(() => backupFolder(path.join(dir, inside), {}), /inside the git repository/);
});

test('before production changes a backup is taken; with no folder set it says so, and one that fails stops the change unless told to go on', async () => {
  const run = async (o) => {
    const did = [], set = { FLEET_BACKUP_DIR: path.resolve('/fleet-backups') };
    const first = ({ goOn }) => backupFirst({ goOn, env: o.unset ? {} : set, say: (line) => did.push(line), take: async (folder) => { did.push(folder); if (o.fails) throw new Error('the disk is full'); } });
    await release('some-ref', { goOn: o.goOn, first, start: (ref) => did.push(`release ${ref}`) }).catch((e) => did.push(e.message));
    return did;
  };
  assert.deepEqual(await run({}), [path.resolve('/fleet-backups'), 'release some-ref']);
  const unset = await run({ unset: true });
  assert.match(unset[0], /^no backup was taken first: set FLEET_BACKUP_DIR [^\n]*$/);
  assert.deepEqual(unset.slice(1), ['release some-ref']);
  const failed = await run({ fails: true });
  assert.match(failed.at(-1), /production was not changed: the disk is full.*--even-without-backup/);
  assert.ok(!failed.includes('release some-ref'));
  assert.deepEqual((await run({ fails: true, goOn: true })).slice(1), ['the backup failed, and you said to go on without one: the disk is full', 'release some-ref']);
  // `deploy` needs a cluster: that it takes one before helm changes anything is read from its code.
  const deploy = fs.readFileSync(path.join(ROOT, 'tools/k8s/prod.mjs'), 'utf8').split('async function deploy')[1];
  assert.ok(deploy.indexOf('await backupFirst({ goOn })') > 0 && deploy.indexOf('await backupFirst({ goOn })') < deploy.indexOf("helm(['upgrade'"));
});

test('a restore puts a whole backup in the place of a hub\'s data and keeps what was there; a changed one changes nothing', async (t) => {
  const dir = scratch(t), made = await takeOf(hubData(dir), path.join(dir, 'to'));
  const data = path.join(dir, 'other'), arrive = () => { const at = path.join(dir, 'arrived'); fs.rmSync(at, { recursive: true, force: true }); fs.cpSync(made, at, { recursive: true }); fs.rmSync(path.join(at, 'READ-ME.txt')); return at; };
  put(data, 'fleet.db', 'what was there');
  for (const harm of [(at) => fs.appendFileSync(path.join(at, 'hub/fleet.db'), 'x'), (at) => put(at, 'hub/other', ''), (at) => fs.rmSync(path.join(at, 'hub/vault.db'))]) {
    const at = arrive();
    harm(at);
    assert.throws(() => swap(at, data), /did not arrive whole/);
    assert.deepEqual(names(data), ['fleet.db']);
  }
  const at = arrive();
  put(at, 'hub/vault.key', KEY);
  const before = swap(at, data);
  assert.equal(fs.readFileSync(path.join(before, 'fleet.db'), 'utf8'), 'what was there');
  const db = new DatabaseSync(path.join(data, 'vault.db'));
  try { assert.deepEqual(db.prepare('SELECT text FROM secrets ORDER BY id').all().map((r) => r.text), ['one', 'two']); } finally { db.close(); }
  assert.deepEqual(fs.readFileSync(path.join(data, 'vault.key')), KEY);
});

test('a restore is for a test environment only, and takes the vault\'s key as it was kept', async (t) => {
  const dir = scratch(t);
  await assert.rejects(restore('fleet-prod', { from: dir }), /not a test environment/);
  await assert.rejects(restore('fleet-env-x', { from: dir }), /not a finished backup/);
  put(dir, 'raw', KEY);
  put(dir, 'text', `${KEY.toString('base64')}\r\n`);
  put(dir, 'other', 'hunter2');
  assert.deepEqual([readKey(path.join(dir, 'raw')), readKey(path.join(dir, 'text'))], [KEY, KEY]);
  assert.throws(() => readKey(path.join(dir, 'other')), (e) => /not a vault's key/.test(e.message) && !e.message.includes('hunter2'));
});

test('a node\'s volume is never named, and what runs in the pod needs nothing but Node', () => {
  const text = (f) => fs.readFileSync(path.join(ROOT, 'tools/k8s', f), 'utf8');
  // P-3: a node's data holds the accounts' Claude logins.
  for (const f of ['backup.mjs', 'backup-in-pod.mjs', 'restore.mjs']) assert.doesNotMatch(text(f), /deploy\/node|\/data\/node|node-data|app=node/, f);
  for (const [, from] of text('backup-in-pod.mjs').matchAll(/^import .* from '(.+)';$/gm)) assert.match(from, /^node:/);
});
