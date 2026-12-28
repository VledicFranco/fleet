// The parts of a backup, on plain folders (no cluster): a copy of databases that are being written is whole, the file
// of the vault's key is never in it, one that is not whole is never called a backup, and nothing is removed but what Fleet made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { LIST, listed, stage, swap } from './backup-in-pod.mjs';
import { KEEP, STORES, backupFolder, keepLast, onlyMine, prove, take } from './backup.mjs';
import { KEY, RELEASE, atRest, hubData, names, on, open, put, scratch } from './backup.testkit.mjs';
import { ROOT } from './kube.mjs';
import { backupFirst, release } from './prod.mjs';
import { readKey, restore } from './restore.mjs';

const fetchOf = (data) => (dir) => ({ release: RELEASE, ...stage(data, dir) });
const takeOf = (data, folder, say = () => {}) => take({ from: 'fleet-prod', folder, fetch: fetchOf(data), say });

test('a copy taken while another process writes opens, with every transaction whole and all that was written before it', async (t) => {
  const dir = scratch(t), data = path.join(dir, 'data'), file = path.join(data, 'fleet.db');
  fs.mkdirSync(data);
  const writer = spawn(process.execPath, ['--input-type=module', '-e', `
    import { DatabaseSync } from 'node:sqlite';
    const db = new DatabaseSync(process.argv[1]), text = 'x'.repeat(3000), pause = new Int32Array(new SharedArrayBuffer(4));
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; CREATE TABLE one (n INTEGER PRIMARY KEY, t TEXT); CREATE TABLE two (n INTEGER PRIMARY KEY, t TEXT)');
    for (let n = 1; ; n++) {
      db.exec('BEGIN IMMEDIATE'); db.prepare('INSERT INTO one VALUES (?, ?)').run(n, text); db.prepare('INSERT INTO two VALUES (?, ?)').run(n, text); db.exec('COMMIT');
      if (n === 20) console.log('writing');
      // At full speed at first; then with a pause, or on a slow computer it writes faster than it is copied, each copy takes
      // longer than the one before, and it fills the memory of every container beside it.
      if (n > 5000) Atomics.wait(pause, 0, 0, 2);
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
    assert.match(text, /not in it:?[^]*the file of the vault's key/i);
    assert.match(text, /\/data\/hub\/vault\.key/, 'it says where the key is');
    assert.match(text, /tokens/, 'and that it holds secrets');
    assert.doesNotMatch(text, /stand-in/);
  }
  assert.match(said.join('\n'), /old\/copy\.bin/, 'what else was left out is said');
  assert.match(fs.readFileSync(path.join(made, 'READ-ME.txt'), 'utf8'), /dumps were not searched for it/, 'no more is said of the key than was looked at');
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
    // Every row is there, and counted: only the integrity check finds it.
    'missing from index': (d, l) => {
      const f = path.join(d, 'hub/fleet.db'), db = new DatabaseSync(f);
      db.exec('CREATE INDEX of_events ON events(text)');
      db.close();
      const bytes = fs.readFileSync(f);
      bytes.write('CREATE INDEX of_events ON events(id  )', bytes.indexOf('CREATE INDEX of_events ON events(text)'));
      fs.writeFileSync(f, bytes);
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

test('a database at rest is known by its first bytes, a link is no file of the hub\'s, and a file that goes away meanwhile stops nothing', (t) => {
  const dir = scratch(t), data = atRest(dir), looked = fs.readdirSync;
  put(dir, 'elsewhere/of-another', 'x');
  fs.symlinkSync(path.join(dir, 'elsewhere'), path.join(data, 'link'), 'junction');
  t.mock.method(fs, 'readdirSync', (at, ...o) => {
    if (path.resolve(String(at)) !== data) return looked(at, ...o);
    put(data, 'going.tmp', 'x');
    try { return looked(at, ...o); } finally { fs.rmSync(path.join(data, 'going.tmp')); }
  });
  const list = stage(data, path.join(dir, 'out'));
  assert.deepEqual(list.databases['hub/later.state'], { things: 2 });
  assert.deepEqual(list.leftOut, ['link', 'models/', 'vault.key']);
  assert.ok(!list.files.some((f) => /link|going/.test(f.path)));
});

test('a database that lost its first page, all its bytes, or itself is never passed over: no backup is made, and it is named', async (t) => {
  const zero = (f) => fs.writeFileSync(f, fs.readFileSync(f).fill(0, 0, 4096));
  const damage = {
    'vault.db does not open: file is not a database': (d) => zero(path.join(d, 'vault.db')),
    'memory.db does not open: file is not a database': (d) => zero(path.join(d, 'memory.db')),
    'later.state does not open: file is not a database': (d) => { zero(path.join(d, 'later.state')); put(d, 'later.state-wal', ''); },
    'vault.db does not open: it has no table': (d) => fs.writeFileSync(path.join(d, 'vault.db'), ''),
    // The hub still holds it open, or was killed.
    'vault.db is gone, and what was last written to it is still in vault.db-wal': (d) => { fs.rmSync(path.join(d, 'vault.db')); put(d, 'vault.db-wal', 'what was written last'); },
  };
  for (const [why, harm] of Object.entries(damage)) {
    const dir = scratch(t), data = atRest(dir), to = path.join(dir, 'to');
    harm(data);
    await assert.rejects(takeOf(data, to), (e) => e.message.includes(why), why);
    assert.deepEqual(fs.readdirSync(to), [], why);
  }
});

test('a database the backup before had and the hub no longer has: no backup is made, and none is removed', async (t) => {
  const dir = scratch(t), data = atRest(dir), to = path.join(dir, 'to');
  const first = path.basename(await takeOf(data, to)), second = 'fleet-backup-20260101T000000Z';
  // An older one, without it: the newest is what counts.
  fs.cpSync(path.join(to, first), path.join(to, second), { recursive: true });
  put(to, `${second}/${LIST}`, JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(to, first, LIST), 'utf8')), name: second, databases: { 'hub/fleet.db': {} } }));
  for (const f of ['vault.db', 'vault.db-wal', 'vault.db-shm']) fs.rmSync(path.join(data, f), { force: true });
  const again = (from) => take({ from, folder: to, fetch: fetchOf(data), say: () => {}, now: new Date('2030-01-01') });
  await assert.rejects(again('fleet-prod'), (e) => e.message.includes(`vault.db is in ${first} and no longer in the hub's data`));
  assert.deepEqual(fs.readdirSync(to).sort(), [first, second].sort());
  await again('fleet-env-x'); // another Fleet's backups say nothing of this one's
});

test('a picture made while the databases are copied is in the backup, as the row that names it is', (t) => {
  const dir = scratch(t), data = hubData(dir), looked = fs.readdirSync;
  let looks = 0;
  // Just after the first look at a folder: a new picture in it, and its row.
  t.mock.method(fs, 'readdirSync', (at, ...o) => {
    const seen = looked(at, ...o);
    if (path.resolve(String(at)) === data && !looks++) {
      put(data, 'later.png', 'a new picture');
      open[0].exec("INSERT INTO events (text) VALUES ('later.png')");
    }
    return seen;
  });
  const list = stage(data, path.join(dir, 'out'));
  assert.equal(list.databases['hub/fleet.db'].events, 3, 'its row is in the copy');
  assert.ok(list.files.some((f) => f.path === 'hub/later.png'), 'so it is too');
});

test('the vault\'s key written into a database is found there, and the backup says so instead of the opposite', async (t) => {
  for (const [table, value] of [['events', `${'x'.repeat(4070)}${KEY.toString('base64')}${'y'.repeat(9000)}`], ['episodes', KEY]]) {
    const dir = scratch(t), data = hubData(dir), said = [];
    const db = open.at(table === 'events' ? -4 : -3);
    db.prepare(`INSERT INTO ${table} (text) VALUES (?)`).run(value);
    const made = await takeOf(data, path.join(dir, 'to'), (line) => said.push(line));
    const name = table === 'events' ? /fleet\.db/ : /memory\.db/;
    const about = said.filter((line) => /the vault's key/.test(line));
    assert.equal(about.length, 1);
    assert.match(about[0], name);
    assert.doesNotMatch(about[0], /not in it/);
    const text = fs.readFileSync(path.join(made, 'READ-ME.txt'), 'utf8');
    assert.match(text, /THE VAULT'S KEY IS IN IT/);
    assert.doesNotMatch(text, /are sealed|^- the vault's key,/m);
    assert.match(text, name);
    assert.match(text, /^- the file of the vault's key, \/data\/hub\/vault\.key/m, 'where to find it is still said');
    assert.ok(![...said, text].some((x) => x.includes(KEY.toString('base64'))));
  }
});

test('a hub without its vault\'s key: nothing was looked for, and the backup says that it may be in it, never that it is not', async (t) => {
  for (const [why, without] of [['no file', (d) => fs.rmSync(path.join(d, 'vault.key'))], ['an empty one', (d) => put(d, 'vault.key', '')]]) {
    const dir = scratch(t), data = hubData(dir), said = [];
    open.at(-4).prepare('INSERT INTO events (text) VALUES (?)').run(`the key: ${KEY.toString('base64')}`);
    without(data);
    const made = await takeOf(data, path.join(dir, 'to'), (line) => said.push(line)), text = fs.readFileSync(path.join(made, 'READ-ME.txt'), 'utf8');
    for (const x of [said.join('\n'), text]) {
      assert.match(x, /the hub has no key in \/data\/hub\/vault\.key[^]*may be written in/i, why);
      assert.match(x, /opens only with the key you kept/, why);
      assert.doesNotMatch(x, /none of those|not in it the file|keep \/data\/hub\/vault\.key|the file of the vault's key/, why);
    }
  }
});

test('every database of MongoDB is dumped, its users\' accounts are never put back, and one of Postgres that is not dumped is named', async (t) => {
  // The dumps need a cluster: which databases they take is read from the commands.
  assert.doesNotMatch(STORES.mongo.dump, /--db|\s-d\s|--nsInclude/);
  for (const own of ['admin', 'config']) assert.ok(STORES.mongo.back.includes(`--nsExclude '${own}.*'`), own);
  assert.doesNotMatch(STORES.mongo.back, /--nsInclude/);
  assert.match(STORES.postgres.others, /pg_database/);
  const dir = scratch(t), said = [], data = hubData(dir);
  const made = await take({ from: 'fleet-prod', folder: path.join(dir, 'to'), fetch: (d) => ({ ...fetchOf(data)(d), notDumped: ['research'] }), say: (line) => said.push(line) });
  for (const text of [said.join('\n'), fs.readFileSync(path.join(made, 'READ-ME.txt'), 'utf8')]) assert.match(text, /Postgres.*\bresearch\b/);
});

test('a check of a datastore changes nothing, and a restore of one is whole or not at all: by the command\'s words, and by hand in the same ones', () => {
  const { postgres, mongo } = STORES, has = (command, ...words) => { for (const w of words) assert.ok(` ${command} `.includes(` ${w} `), `${w}: ${command}`); };
  has(mongo.tries, '--dryRun', '--archive', '--gzip');
  has(mongo.back, '--drop', '--archive', '--gzip'); // without --drop, what is there wins over what comes back
  assert.doesNotMatch(mongo.back, /--dryRun/);
  has(mongo.dump, '--archive', '--gzip');
  has(postgres.dump, '-Fc');
  has(postgres.read, '-f /dev/null');
  has(postgres.back, '--clean', '--if-exists', '--exit-on-error', '--single-transaction');
  has(postgres.roles.dump, '--roles-only'); // else every database is in it, in clear
  has(postgres.roles.back, '-v ON_ERROR_STOP=1', '--single-transaction');
  // Production is restored by hand: the document's commands are these, in this order.
  const plain = (command) => command.replaceAll(/"\$POSTGRES_(USER|DB)"/g, 'fleet').replaceAll(/["']/g, '');
  const recipe = fs.readFileSync(path.join(ROOT, 'docs/standards/kubernetes.md'), 'utf8').split('**Restore production**')[1].split('```')[1];
  const byHand = [...recipe.matchAll(/k exec -i deploy\/(?:postgres|mongo) -- (?:sh -c )?(.+?) < "\$b\//g)].map(([, command]) => plain(command));
  assert.deepEqual(byHand, [postgres.read, mongo.tries, postgres.roles.back, postgres.back, mongo.back].map(plain));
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
    made(5, { list: { name: 'fleet-backup-20250101T000000Z' } }), made(0, { name: 'fleet-backup-old' }), made(0, { name: 'photos' }), made(0),
  ];
  // A link in the place of a file it made: what is behind it is somebody's.
  fs.rmSync(path.join(dir, kept[7], 'hub/fleet.db'));
  fs.symlinkSync(scratch(t), path.join(dir, kept[7], 'hub/fleet.db'), 'junction');
  const old = [made(6), made(7)];
  const last = Array.from({ length: KEEP }, (_, i) => made(10 + i));
  const { removed, leftAlone } = keepLast(dir, 'fleet-prod', last.at(-1));
  assert.deepEqual(removed, old);
  assert.deepEqual(fs.readdirSync(dir).sort(), [...kept, ...last].sort());
  assert.deepEqual(leftAlone, [kept[7], kept[0], kept[1], kept[3], kept[4]], 'and it names what it left for the owner to remove');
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

test('an empty Fleet under the same name, on a new computer or a new volume, removes no backup of the one before', async (t) => {
  const dir = scratch(t), to = path.join(dir, 'to'), said = [];
  const real = path.basename(await takeOf(hubData(dir), to));
  const far = scratch(t), empty = hubData(far);
  put(empty, 'secrets.json', '{"nodeToken":"stand-in","cookieSecret":"made anew"}');
  const day = (d) => new Date(Date.UTC(2030, 0, d));
  for (let d = 1; d <= KEEP + 1; d++) await take({ from: 'fleet-prod', folder: to, fetch: fetchOf(empty), say: (line) => said.push(line), now: day(d) });
  const there = fs.readdirSync(to);
  assert.ok(there.includes(real), 'the only one with anything in it stays');
  assert.equal(there.length, KEEP + 1, 'and its own old ones go');
  assert.match(said.at(-1), new RegExp(`left +${real}: .*another hub`));
  const list = fs.readFileSync(path.join(to, there.at(-1), LIST), 'utf8');
  assert.doesNotMatch(list, /made anew|stand-in/, 'what tells them apart is no secret');
});

test('a disk that says it set the rights and did not is found out; one that did is not blamed for the letters of its path or its user', (t) => {
  const dir = scratch(t), me = 'S-1-5-21-1-2-3-1001', done = '\r\nSuccessfully processed 1 files; Failed processing 0 files\r\n';
  // What icacls saves when it is asked for the rights, after a set that it said went well. A user's name comes in letters nobody can read back.
  const asked = (rights, user = me) => onlyMine(dir, { windows: true, call: (exe, args, { cwd } = {}) => {
    if (/whoami/.test(exe)) return `"pc\\jos\ufffd","${user}"\r\n`;
    if (args.includes('/save')) fs.writeFileSync(path.join(cwd, args.at(-1)), `.\r\n${rights}\r\n`, 'utf16le');
    return done;
  } });
  assert.equal(asked(`D:PAI(A;OICI;FA;;;${me})`), true);
  assert.equal(asked(`D:P(A;OICI;FA;;;${me})`), true);
  assert.equal(asked('D:PAI(A;OICI;FA;;;LA)', 'S-1-5-21-1-2-3-500'), true, "Windows' own Administrator");
  for (const rights of ['D:(A;;FA;;;WD)', 'D:PAI(A;OICI;FA;;;WD)', 'D:NO_ACCESS_CONTROL', '', `D:(A;OICIID;FA;;;${me})`, 'D:PAI(A;OICI;FA;;;S-1-5-21-1-2-3-1002)', 'D:PAI(A;OICI;FA;;;LA)', `D:PAI(A;OICI;0x1200a9;;;${me})`, `D:PAI(A;OICI;FA;;;${me})(A;OICI;FR;;;WD)`, `D:PAI(A;OICI;FA;;;WD)(A;OICI;FA;;;${me})`]) assert.equal(asked(rights), false, rights);
  assert.deepEqual(fs.readdirSync(dir), [], 'and it leaves nothing in the folder');
  // The real tools: in a folder whose name no code page of Windows' has whole, then where the rights were not set.
  const own = path.join(dir, 'José ñ 日本');
  fs.mkdirSync(own);
  assert.equal(onlyMine(own), true);
  if (process.platform !== 'win32') return;
  const other = scratch(t);
  assert.equal(onlyMine(other, { call: (exe, args, o) => (args.includes('/grant:r') ? done : execFileSync(exe, args, { encoding: 'utf8', ...o })) }), false);
});

test('a backup on a disk that keeps no rights says that whoever can open it can read it', async (t) => {
  const dir = scratch(t), data = atRest(dir);
  for (const [close, says] of [[() => true, /Only your user of this computer may open it/], [() => false, /THIS DISK KEEPS NO RIGHTS/]]) {
    const said = [];
    await take({ from: 'fleet-prod', folder: path.join(dir, `to-${close()}`), fetch: fetchOf(data), say: (line) => said.push(line), close });
    assert.match(said.find((line) => /secrets/.test(line)), says);
  }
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
  // SQLite on Windows opens no path longer than 259: that of the longest name in the backup's folder.
  const long = (n) => path.join(dir, 'x'.repeat(n - '/fleet-backup-20300101T000000Z/hub/memory.db'.length - dir.length - 1));
  on(t, 'win32');
  assert.equal(backupFolder(long(259), {}), long(259));
  assert.throws(() => backupFolder(long(260), {}), (e) => e.message.startsWith(`${long(260)}: this path is too long for Windows`) && /Nothing was copied/.test(e.message));
  on(t, 'linux');
  assert.equal(backupFolder(long(260), {}), long(260));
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
  for (const harm of [(at) => fs.appendFileSync(path.join(at, 'hub/fleet.db'), 'x'), (at) => put(at, 'hub/other', ''), (at) => fs.rmSync(path.join(at, 'hub/vault.db')),
    (at) => { fs.rmSync(path.join(at, 'hub/persona.json')); fs.symlinkSync(dir, path.join(at, 'hub/persona.json'), 'junction'); },
    (at) => fs.symlinkSync(dir, path.join(at, 'hub/vault.key'), 'junction')]) {
    const at = arrive();
    harm(at);
    assert.throws(() => swap(at, data), /did not arrive whole/);
    assert.deepEqual(names(data), ['fleet.db']);
  }
  const at = arrive();
  put(at, 'hub/vault.key', KEY);
  fs.chmodSync(path.join(at, 'hub/fleet.db'), 0o644);
  const before = swap(at, data);
  assert.ok(!fs.existsSync(at), 'no second copy of it is left');
  if (process.platform !== 'win32') for (const f of names(data)) assert.equal(fs.statSync(path.join(data, f)).mode & 0o077, 0, f);
  assert.equal(fs.readFileSync(path.join(before, 'fleet.db'), 'utf8'), 'what was there');
  const db = new DatabaseSync(path.join(data, 'vault.db'));
  try { assert.deepEqual(db.prepare('SELECT text FROM secrets ORDER BY id').all().map((r) => r.text), ['one', 'two']); } finally { db.close(); }
  assert.deepEqual(fs.readFileSync(path.join(data, 'vault.key')), KEY);
});

test('a restore is for a test environment only, and takes the vault\'s key as it was kept', async (t) => {
  const dir = scratch(t);
  await assert.rejects(restore('fleet-prod', { from: dir }), /not a test environment/);
  await assert.rejects(restore('fleet-env-x', {}), /which backup\?/);
  await assert.rejects(restore('fleet-env-x', { from: dir }), /not a finished backup/);
  put(dir, 'raw', KEY);
  put(dir, 'text', `${KEY.toString('base64')}\r\n`);
  put(dir, 'other', 'hunter2');
  const spoiled = await takeOf(hubData(dir), path.join(dir, 'to'));
  fs.appendFileSync(path.join(spoiled, 'hub/vault.db'), 'x');
  await assert.rejects(restore('fleet-env-x', { from: spoiled }), /vault\.db is not what was copied/, 'nothing of the environment is touched for a backup that is not whole');
  assert.deepEqual([readKey(path.join(dir, 'raw')), readKey(path.join(dir, 'text'))], [KEY, KEY]);
  assert.throws(() => readKey(path.join(dir, 'other')), (e) => /not a vault's key/.test(e.message) && !e.message.includes('hunter2'));
});

test('a node\'s volume is never named, and what runs in the pod needs nothing but Node', () => {
  const text = (f) => fs.readFileSync(path.join(ROOT, 'tools/k8s', f), 'utf8');
  // P-3: a node's data holds the accounts' Claude logins.
  for (const f of ['backup.mjs', 'backup-in-pod.mjs', 'restore.mjs']) assert.doesNotMatch(text(f), /deploy\/node|\/data\/node|node-data|app=node/, f);
  for (const [, from] of text('backup-in-pod.mjs').matchAll(/^import .* from '(.+)';$/gm)) assert.match(from, /^node:/);
});
