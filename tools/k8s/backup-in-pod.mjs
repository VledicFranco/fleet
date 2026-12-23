// The part of a backup that works beside the hub's files. backup.mjs and restore.mjs pipe this file to `node -` in the
// hub's pod, and use its parts on this computer too (so do the tests, on plain folders).
//   stage           copies the hub's data, while the hub runs, into a new folder under /tmp and prints the copy's list
//   check <folder>  compares a backup put there with its list, and changes nothing: before anything is replaced
//   swap <folder>   the same, then puts it in the place of the hub's data (restore.mjs)
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = '/data';
const STAGE = 'fleet-backup-';
/** The list of a backup's files, in its folder. */
export const LIST = 'backup.json';
/** The vault's key, under this name or one made from it (its temporary file, an old copy): never in a backup. */
export const isKey = (file) => /vault\.key/i.test(file);
/** Downloaded again by the hub (docs/spec.md, FLEET_MEMORY_EMBED). */
export const CACHE = 'models/';

/** Every file under `dir`, as a/b/c. `odd`: not a plain file (a link, a socket). */
export function filesIn(dir, at = '') {
  return fs.readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesIn(dir, `${at}${e.name}/`) : [{ file: at + e.name, odd: !e.isFile() }]));
}

export function sha256(file) {
  const hash = crypto.createHash('sha256'), part = Buffer.allocUnsafe(1 << 20), fd = fs.openSync(file, 'r');
  try { for (let n; (n = fs.readSync(fd, part)) > 0;) hash.update(part.subarray(0, n)); } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
export const listed = (dir, file) => ({ path: file, bytes: fs.statSync(path.join(dir, file)).size, sha256: sha256(path.join(dir, file)) });

/** How the files under `dir` are not what the list says, in words; null when each is there, whole, and no other is. `also`: may be there. */
export function differs(dir, files, also = []) {
  const known = new Set([...files.map((f) => f.path), ...also]), there = filesIn(dir);
  const plain = new Set(there.filter((f) => !f.odd).map((f) => f.file));
  const wrong = there.filter((f) => f.odd || !known.has(f.file)).map((f) => `${f.file} does not belong there`);
  for (const f of files) {
    if (!plain.has(f.path)) wrong.push(`${f.path} is missing`);
    else if (listed(dir, f.path).sha256 !== f.sha256) wrong.push(`${f.path} is not what was copied`);
  }
  return wrong.length ? wrong.slice(0, 5).join('; ') : null;
}

// Loaded when used: Node 24 warns that it is experimental, and most of these tools' commands open no database.
const sqlite = () => process.getBuiltinModule('node:sqlite').DatabaseSync;

const quoted = (name) => `"${name.replaceAll('"', '""')}"`;
const tablesOf = (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all().map((t) => t.name);

/** How many rows each table of a database has, once SQLite has read all of it and found nothing wrong. */
export function rowsOf(file) {
  const db = new (sqlite())(file, { readOnly: true });
  try {
    const said = db.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check);
    if (said.join() !== 'ok') throw new Error(said.slice(0, 3).join('; '));
    const tables = tablesOf(db);
    // SQLite takes a file cut to nothing for a new database.
    if (!tables.length) throw new Error('it has no table');
    return Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT count(*) AS n FROM ${quoted(t)}`).get().n]));
  } finally { db.close(); }
}

/** Whether a value in a database has one of these bytes in it. Asked of its rows: in its file a long value lies in pieces. */
function holds(file, wanted) {
  const db = new (sqlite())(file, { readOnly: true });
  try {
    return tablesOf(db).some((t) => {
      const has = db.prepare(`SELECT * FROM ${quoted(t)}`).columns().map((c) => `instr(CAST(${quoted(c.name)} AS BLOB), :bytes)`).join(' OR ');
      return wanted.some((bytes) => db.prepare(`SELECT 1 FROM ${quoted(t)} WHERE ${has} LIMIT 1`).get({ bytes }));
    });
  } finally { db.close(); }
}

/**
 * By its first bytes: whatever the hub keeps as a database, now or later, is copied as one. Or by its name, or what SQLite
 * keeps beside it: one that lost its first bytes is then opened, and fails, and is not taken for a small file.
 */
function isDatabase(file) {
  const start = Buffer.alloc(16), fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, start, 0, 16, 0); } finally { fs.closeSync(fd); }
  return start.toString('latin1') === 'SQLite format 3\0' || file.endsWith('.db') || ['-wal', '-shm'].some((s) => fs.existsSync(file + s));
}

/**
 * Copies the hub's data folder into `out`/hub while the hub writes. A database's file alone is no copy (what was written
 * last is in its -wal, and the two change under a reader): VACUUM INTO writes one whole moment of it. The databases go
 * first, so that every file they name (a picture) is there for the second look. Everything else goes as it is, but the
 * vault's key, under any name, what is downloaded again, and what is no plain file. A database that does not open, or
 * whose -wal is there without it, ends the copy. `keyIn`: the databases somebody wrote the vault's key into; `keySought`:
 * false where the hub has no key in its file, so that none could be looked for.
 */
export function stage(data, out) {
  const databases = {}, files = [], keyIn = [], leftOut = new Set();
  const key = fs.existsSync(path.join(data, 'vault.key')) ? fs.readFileSync(path.join(data, 'vault.key')) : null;
  const keys = key?.length ? [key, Buffer.from(key.toString('base64'))] : [];
  const copy = (file, onlyDatabases) => {
    const from = path.join(data, file), name = `hub/${file}`, to = path.join(out, name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (isDatabase(from)) {
      try {
        const db = new (sqlite())(from, { readOnly: true, timeout: 10_000 });
        try { db.prepare('VACUUM INTO ?').run(to); } finally { db.close(); }
        databases[name] = rowsOf(to);
        if (holds(to, keys)) keyIn.push(name);
      } catch (e) { throw new Error(`${file} does not open: ${e.message}`); }
    } else {
      if (onlyDatabases) return;
      const bytes = fs.readFileSync(from), its = file.replace(/-wal$/, '');
      if (its !== file && bytes.length && !fs.existsSync(path.join(data, its))) throw new Error(`${its} is gone, and what was last written to it is still in ${file}`);
      if (keys.some((k) => bytes.includes(k))) return void leftOut.add(file);
      fs.writeFileSync(to, bytes, { mode: 0o600 });
    }
    files.push(listed(out, name));
  };
  for (const onlyDatabases of [true, false]) {
    for (const { file, odd } of filesIn(data)) {
      if (files.some((f) => f.path === `hub/${file}`) || databases[`hub/${file.replace(/-(wal|shm|journal)$/, '')}`]) continue;
      if (file.startsWith(CACHE)) leftOut.add(CACHE);
      else if (odd || isKey(file)) leftOut.add(file);
      // A temporary file may be gone by the time it is read.
      else try { copy(file, onlyDatabases); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
  }
  return { databases, files, keySought: keys.length > 0, keyIn, leftOut: [...leftOut].sort() };
}

/** Throws unless each of the hub's files in the backup at `from` is what its list says; only the vault's key may have been added. */
export function check(from) {
  const { files } = JSON.parse(fs.readFileSync(path.join(from, LIST), 'utf8'));
  const wrong = differs(from, files.filter((f) => f.path.startsWith('hub/')), [LIST, 'hub/vault.key']);
  if (wrong) throw new Error(`the backup did not arrive whole: ${wrong}. The hub's data is as it was`);
}

/** Puts the backup at `from`, once checked, in the place of `data`, which stays beside it under the name this returns. */
export function swap(from, data) {
  check(from);
  for (const { file } of filesIn(from)) fs.chmodSync(path.join(from, file), 0o600);
  const before = `${data}.before-${Date.now()}`;
  fs.renameSync(data, before);
  fs.renameSync(path.join(from, 'hub'), data);
  fs.rmSync(from, { recursive: true });
  return before;
}

/** The commit the hub runs: the release its keeper committed, else the image's own checkout. */
function release(home) {
  let kept = null;
  try { kept = JSON.parse(fs.readFileSync(path.join(home, 'keeper/hub.json'), 'utf8')).current; } catch { /* nothing was released yet */ }
  return kept ?? execFileSync('git', ['-C', '/opt/fleet', 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

/** Copies the data of the hub at `home` into a new folder in `tmp`, for backup.mjs to fetch and then remove. */
export function stageHere(home = HOME, tmp = os.tmpdir()) {
  const data = path.join(home, 'hub');
  // What a copy cut short left behind.
  for (const n of fs.readdirSync(tmp)) if (n.startsWith(STAGE) && Date.now() - fs.statSync(path.join(tmp, n)).mtimeMs > 3_600_000) fs.rmSync(path.join(tmp, n), { recursive: true });
  const { bavail, bsize } = fs.statfsSync(tmp);
  const needed = filesIn(data).reduce((sum, { file }) => sum + (fs.statSync(path.join(data, file), { throwIfNoEntry: false })?.size ?? 0), 0);
  if (bavail * bsize < needed * 1.5) throw new Error(`the copy needs ${Math.ceil(needed / 1e6)} MB, and the pod's disk is almost full: a full one would stop the hub`);
  const at = fs.mkdtempSync(path.join(tmp, STAGE));
  try { return { at, pod: os.hostname(), release: release(home), ...stage(data, at) }; } catch (e) { fs.rmSync(at, { recursive: true, force: true }); throw e; }
}

if (process.argv[1] === '-') {
  process.umask(0o077);
  const [cmd, folder] = process.argv.slice(2);
  const does = {
    stage: () => stageHere(),
    check: () => { check(folder); return { whole: folder }; },
    swap: () => ({ before: swap(folder, path.join(HOME, 'hub')), release: release(HOME) }),
  };
  try { console.log(JSON.stringify(does[cmd]())); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
