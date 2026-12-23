// A backup of a Fleet in the cluster (docs/standards/kubernetes.md, «Back up and restore»): one folder per backup, with a
// consistent copy of the hub's data taken while it runs, a dump of each datastore, and the list that proves them. It holds
// secrets, so only its user may open it; never the file of the vault's key, nor anything of a node, whose volume has the
// accounts' Claude logins (P-3): nothing here ever names one.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import { createGunzip } from 'node:zlib';
import { CACHE, LIST, differs, filesIn, isKey, listed, rowsOf } from './backup-in-pod.mjs';
import { inPod } from './env.mjs';
import { Failure, kubeJson, kubectl, run } from './kube.mjs';

/** How many backups of one Fleet a folder keeps. */
export const KEEP = 7;
const KIND = 'fleet-backup';
const NAME = /^fleet-backup-\d{8}T\d{6}Z$/;
const README = 'READ-ME.txt';
const HOW = 'docs/standards/kubernetes.md, «Back up and restore»';
export const NO_FOLDER = `set FLEET_BACKUP_DIR to a folder on another disk, outside any git repository (${HOW})`;

const MONGO_USER = '-u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin';
const PSQL = 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"';
/**
 * The datastores, by the name of their deployment: how one is dumped, how its dump is read to its end (MongoDB's tool
 * does not: prove() does, and `tries` asks it before a restore, with nothing changed), how it is put back. Postgres goes
 * back first: it takes all of a dump or nothing. A dump of it is of one database, and has none of its users: `others` names
 * the other databases, `roles` are the users. MongoDB makes a database on the first write to it, so all are dumped; its own
 * two (its users and their passwords) stay as they are where the dump is put back. `stays`: what a restore does not bring.
 */
export const STORES = {
  postgres: {
    file: 'postgres.dump', dump: 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"', read: 'pg_restore -f /dev/null',
    back: 'pg_restore --clean --if-exists --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
    others: `${PSQL} -Atc "SELECT datname FROM pg_database WHERE NOT datistemplate AND datname NOT IN (current_database(), 'postgres') ORDER BY 1"`,
    roles: { file: 'postgres.roles.sql', dump: 'pg_dumpall -U "$POSTGRES_USER" --roles-only', back: `${PSQL} -qX -v ON_ERROR_STOP=1 --single-transaction -f -` },
    stays: "what was set on Postgres's database itself, not on what is in it (GRANT … ON DATABASE, ALTER DATABASE, ALTER ROLE … IN DATABASE)",
  },
  mongo: { file: 'mongo.archive.gz', dump: `mongodump --archive --gzip ${MONGO_USER}`, tries: `mongorestore --archive --gzip --dryRun ${MONGO_USER}`, back: `mongorestore --archive --gzip --drop --nsExclude 'admin.*' --nsExclude 'config.*' ${MONGO_USER}`, stays: 'the users you made in MongoDB' },
};

/**
 * What pg_dumpall wrote of the users of Postgres, to be put back anywhere: without Fleet's own, whose password is in the
 * settings of the Fleet it goes to, and each made only where it is not there yet.
 */
export const otherRoles = (sql) => sql.split('\n').filter((line) => !/^(CREATE|ALTER) ROLE fleet( WITH .*)?;$/.test(line))
  .map((line) => (/^CREATE ROLE .*;$/.test(line) ? `DO $fleet$ BEGIN ${line} EXCEPTION WHEN duplicate_object THEN NULL; END $fleet$;` : line)).join('\n');

const dumpsIn = (list) => Object.keys(STORES).filter((s) => list.files.some((f) => f.path === STORES[s].file));

/**
 * Whether Windows cannot work with a backup in `dir`: SQLite opens no file there whose path is longer than 259, and in a
 * folder of nearly that length no program starts. Neither says that this is why.
 */
const tooLong = (dir, databases) => process.platform === 'win32' && databases.some((db) => path.join(dir, db).length > 259);
const TOO_LONG = 'this path is too long for Windows, which opens no database there: use a folder with a shorter one';

/** The folder for backups: the one asked for, else FLEET_BACKUP_DIR. Never one git could commit: a backup holds secrets. */
export function backupFolder(asked, env = process.env) {
  const folder = asked || env.FLEET_BACKUP_DIR;
  if (!folder) throw new Failure(`where to? Name a folder, or ${NO_FOLDER}. Nothing was copied`);
  if (!path.isAbsolute(folder)) throw new Failure(`${folder}: give the whole path. Nothing was copied`);
  // The longest name of the hub's own databases.
  if (tooLong(path.join(folder, 'fleet-backup-20260101T000000Z'), ['hub/memory.db'])) throw new Failure(`${folder}: ${TOO_LONG}. Nothing was copied`);
  for (let d = path.resolve(folder); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) throw new Failure(`${folder} is inside the git repository ${d}, and a backup holds secrets: choose a folder outside it. Nothing was copied`);
    if (d === path.dirname(d)) return path.resolve(folder);
  }
}

/**
 * Leaves a new, empty folder, and all that is put in it, to this user alone. False: its disk keeps no such rights, which
 * is asked of the disk afterwards: one without them can say that setting them went well. The rest is for the tests.
 */
export function onlyMine(dir, { windows = process.platform === 'win32', call = run } = {}) {
  if (!windows) { fs.chmodSync(dir, 0o700); return (fs.statSync(dir).mode & 0o077) === 0; }
  const system = (exe) => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', exe);
  const icacls = (...args) => call(system('icacls.exe'), ['.', ...args], { cwd: dir }), saved = path.join(dir, 'rights');
  try {
    // By number: a name can be another account's in another domain, and what these tools print of a name or a path with
    // other letters than English ones cannot be compared.
    const [me] = /S-1-[\d-]+/.exec(call(system('whoami.exe'), ['/user', '/fo', 'csv', '/nh']));
    icacls('/inheritance:r', '/grant:r', `*${me}:(OI)(CI)F`);
    icacls('/save', path.basename(saved));
    // One entry, not inherited: all rights, for me. Windows writes its built-in Administrator (number 500) as LA.
    const [, whose] = /^D:P(?:AR|AI)*\(A;OICI;FA;;;([^;()]+)\)\s*$/m.exec(fs.readFileSync(saved, 'utf16le'));
    return whose === me || (whose === 'LA' && me.endsWith('-500'));
  } catch { return false; } finally { fs.rmSync(saved, { force: true }); }
}

/** Throws unless the copy in `dir` is whole and opens: every file as listed, every database sound and with its rows. */
export async function prove(dir, list) {
  if (tooLong(dir, Object.keys(list.databases))) throw new Failure(`${dir}: ${TOO_LONG}`);
  if (!/^[0-9a-f]{40}$/.test(list.release)) throw new Failure('the copy does not say which release it was taken from');
  if (!list.databases['hub/fleet.db']) throw new Failure("the copy has no fleet.db: that is not a hub's data");
  const wrong = differs(dir, list.files, [LIST, README]);
  if (wrong) throw new Failure(`the copy is not whole: ${wrong}`);
  if (list.files.some((f) => isKey(f.path))) throw new Failure("the copy has the vault's key in it, which never goes in a backup");
  for (const [db, rows] of Object.entries(list.databases)) {
    let now;
    try { now = rowsOf(path.join(dir, db)); } catch (e) { throw new Failure(`${db} does not open: ${e.message}`); }
    if (!isDeepStrictEqual(now, rows)) throw new Failure(`${db} opens with other rows than were copied`);
  }
  const { file } = STORES.mongo; // its own tool reads a cut archive without a word; the checksum in it does not
  if (dumpsIn(list).includes('mongo')) await pipeline(fs.createReadStream(path.join(dir, file)), createGunzip(), new Writable({ write: (_part, _as, done) => done() })).catch((e) => { throw new Failure(`${file} does not open: ${e.message}`); });
}

export function readList(dir) {
  let list;
  try { list = JSON.parse(fs.readFileSync(path.join(dir, LIST), 'utf8')); } catch { /* said below */ }
  if (list?.kind !== KIND) throw new Failure(`${dir} is not a finished backup of Fleet (no ${LIST} of one in it)`);
  return list;
}

/**
 * Which hub the data in a backup is of, whatever its Fleet is called: the last seven of an empty one on a new computer
 * must not remove those of the one that was lost. Its cookie secret, which a hub keeps for life, as a hash.
 */
function hubOf(dir) {
  try { return crypto.createHash('sha256').update(JSON.parse(fs.readFileSync(path.join(dir, 'hub/secrets.json'), 'utf8')).cookieSecret).digest('hex').slice(0, 16); } catch { return null; }
}

/** Throws when the newest backup of the same hub has a database that this copy has not. */
function noneGone(folder, { from, hub, databases }) {
  const listOf = (n) => { try { return readList(path.join(folder, n)); } catch { return null; } };
  const last = fs.readdirSync(folder).filter((n) => NAME.test(n)).sort().map(listOf).findLast((l) => l?.from === from && l.hub === hub);
  const gone = Object.keys(last?.databases ?? {}).filter((d) => !databases[d]);
  if (gone.length) throw new Failure(`${gone.join(', ')} is in ${last.name} and no longer in the hub's data. If Fleet has no such database any more, move the older backups to another folder`);
}

/** The list of a backup this tool made, whose folder holds nothing else; null for any other folder. */
function madeHere(dir) {
  try {
    const list = readList(dir), ours = new Set([...list.files.map((f) => f.path), LIST, README]);
    return fs.lstatSync(dir).isDirectory() && list.name === path.basename(dir) && filesIn(dir).every((f) => !f.odd && ours.has(f.file)) ? list : null;
  } catch { return null; }
}

/**
 * Removes the oldest backups of `from`'s `hub` beyond the last KEEP, never `just`, nor a folder it cannot show it made. One
 * that cannot be removed (a file of it is open) takes nothing from the new one: it is named with those left alone.
 */
export function keepLast(folder, from, just, hub) {
  const named = fs.readdirSync(folder).filter((n) => NAME.test(n)).sort();
  const lists = new Map(named.map((n) => [n, madeHere(path.join(folder, n))]));
  const mine = named.filter((n) => lists.get(n)?.from === from && lists.get(n).hub === hub);
  const removed = [], leftAlone = named.filter((n) => !lists.get(n) || (lists.get(n).from === from && !mine.includes(n)));
  for (const n of mine.slice(0, Math.max(0, mine.length - KEEP)).filter((x) => x !== just)) {
    try { fs.rmSync(path.join(folder, n), { recursive: true, maxRetries: 3 }); removed.push(n); } catch { leftAlone.push(n); }
  }
  return { removed, leftAlone };
}

/** What else a backup has not, in words: files it left, databases it did not dump. */
const alsoNot = ({ leftOut, notDumped = [] }) => {
  const files = leftOut.filter((f) => f !== CACHE && !isKey(f));
  return [...(files.length ? [`${files.join(', ')}: with the vault's key in it, or no plain file`] : []), ...(notDumped.length ? [`Postgres's other databases (${notDumped.join(', ')}): only Fleet's own is dumped`] : [])];
};

/** What a restore of these datastores does not bring back, for whoever has to make it again. */
const notBack = (stores) => stores.map((s) => STORES[s].stays);

/** What a backup's reader is told of the vault's key: only what was looked at. */
const ofTheKey = ({ keySought, keyIn }) => {
  if (keyIn.length) return `THE VAULT'S KEY IS IN IT: it was written into ${keyIn.join(', ')},
so whoever opens this folder can read your vault too.`;
  return keySought
    ? `The values in your vault (hub/vault.db) are sealed. The key in the hub's vault.key was looked for, as it is and in base64, in
the hub's files and databases, and is in none of those here; the datastores' dumps were not searched for it.`
    : `The values in your vault (hub/vault.db) are sealed, BUT THEIR KEY MAY BE IN HERE: the hub has no key in /data/hub/vault.key, so
nothing was looked for, and it may be written in what you or a session wrote.`;
};

const readme = (list) => `A backup of Fleet (${list.from}), taken ${list.takenAt} from release ${list.release}.

IT HOLDS SECRETS. In clear: the hub's tokens (hub/secrets.json), and all that you and your sessions wrote
(hub/fleet.db, hub/memory.db, the datastores).
${ofTheKey(list)}

NOT IN IT, so keep them somewhere else:
${list.keySought ? "- the file of the vault's key, /data/hub/vault.key in the hub's pod: the vault in this backup opens only with it;" : '- the key of the vault, which the hub does not have: the vault in this backup opens only with the key you kept;'}
- the file you gave \`prod secrets\`: the passwords of the datastores and your settings.
Nor the Claude logins of your accounts: log each one in again.
${alsoNot(list).map((x) => `Nor ${x}.\n`).join('')}${notBack(dumpsIn(list)).map((x) => `A restore does not put back ${x}: that is yours to do again.\n`).join('')}
How to keep the key, and how to restore: ${HOW}.
A file you add to this folder keeps Fleet from removing it when it is old.
`;

/** Takes one backup of `from` into `folder`: `fetch` fills the new folder and says what it put there. Returns the folder, proven. */
export async function take({ from, folder, fetch, say = console.log, now = new Date(), close = onlyMine }) {
  const takenAt = now.toISOString(), name = `fleet-backup-${takenAt.replace(/[-:]|\.\d+/g, '')}`, dir = path.join(folder, name);
  let made = false, list;
  try {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    fs.mkdirSync(dir, { mode: 0o700 });
    made = true;
    const mine = close(dir);
    list = { kind: KIND, name, from, takenAt, ...await fetch(dir) };
    list.hub = hubOf(dir);
    for (const { file } of filesIn(dir)) fs.chmodSync(path.join(dir, file), 0o600);
    await prove(dir, list);
    noneGone(folder, list);
    fs.writeFileSync(path.join(dir, README), readme(list), { mode: 0o600 });
    // Last: a folder without its list is not a backup.
    fs.writeFileSync(path.join(dir, LIST), JSON.stringify(list, null, 1), { mode: 0o600 });
    const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);
    const opened = [...Object.entries(list.databases).map(([db, rows]) => `${path.basename(db)} (${sum(Object.values(rows))} rows)`), ...dumpsIn(list).map((s) => STORES[s].file)];
    say(`backup      ${dir}`);
    say(`  opened    ${opened.join(', ')}; ${list.files.length} files, ${(sum(list.files.map((f) => f.bytes)) / 1e6).toFixed(1)} MB, from release ${list.release.slice(0, 12)}`);
    say(`  secrets   it holds the hub's tokens and all you wrote, in clear. ${mine ? 'Only your user of this computer may open it' : 'THIS DISK KEEPS NO RIGHTS: whoever can open it can read them'}`);
    if (!list.keySought) say(`  THE KEY   the hub has no key in /data/hub/vault.key, so none was looked for: it may be written in this backup, whose vault opens only with the key you kept (${HOW})`);
    else say(list.keyIn.length
      ? `  THE KEY   the vault's key is written in ${list.keyIn.join(', ')}: whoever opens this backup can read your vault. Keep /data/hub/vault.key somewhere else all the same (${HOW})`
      : `  not in it the file of the vault's key, without which its vault never opens: keep /data/hub/vault.key somewhere else (${HOW})`);
    for (const x of alsoNot(list)) say(`  nor       ${x}`);
  } catch (e) {
    if (made) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    throw e instanceof Failure ? e : new Failure(e.message);
  }
  const { removed, leftAlone } = keepLast(folder, from, name, list.hub);
  if (removed.length) say(`  removed   ${removed.join(', ')}: the last ${KEEP} are kept`);
  if (leftAlone.length) say(`  left      ${leftAlone.join(', ')}: not finished, in use, of another hub, or with files Fleet did not put there; yours to remove`);
  return dir;
}

function withFile(file, flags, use) {
  const fd = fs.openSync(file, flags, 0o600);
  try { return use(fd); } finally { fs.closeSync(fd); }
}
const storesOf = (ns, kube) => { const there = kubeJson(['-n', ns, 'get', 'deploy'], kube).items.map((d) => d.metadata.name); return Object.keys(STORES).filter((s) => there.includes(s)); };
function inStore(ns, store, command, { kube, ...files }) {
  try { return kube(['-n', ns, 'exec', ...(files.stdin ? ['-i'] : []), `deploy/${store}`, '--', 'sh', '-c', command], files); } catch (e) { throw new Failure(`the datastore ${store}: ${e.message}`); }
}

/** Fills `dir` from the hub's pod and the datastores of `ns`; returns what is in it (take). */
export function fetchFrom(ns, dir, kube = kubectl) {
  const { at, pod, ...list } = JSON.parse(inPod(ns, ['stage'], { script: 'backup-in-pod.mjs', show: false, kube }));
  if (!/^\/tmp\/fleet-backup-\w+$/.test(at)) throw new Failure(`the hub's pod copied to ${at}, not where it was told`);
  // cp takes the C: of a whole Windows path for a pod's name, so it starts in the folder.
  try { kube(['-n', ns, 'cp', '--retries=5', `${pod}:${at}/hub`, 'hub'], { cwd: dir }); } finally {
    try { kube(['-n', ns, 'exec', pod, '--', 'rm', '-rf', at]); } catch { /* what failed before it is what matters, and a later backup removes it */ }
  }
  for (const s of storesOf(ns, kube)) {
    const { file, dump, others, read, roles } = STORES[s];
    withFile(path.join(dir, file), 'wx', (out) => inStore(ns, s, dump, { out, kube }));
    if (read) withFile(path.join(dir, file), 'r', (stdin) => inStore(ns, s, read, { stdin, kube }));
    if (others) list.notDumped = inStore(ns, s, others, { kube }).split('\n').filter(Boolean);
    if (roles) fs.writeFileSync(path.join(dir, roles.file), otherRoles(inStore(ns, s, roles.dump, { kube })), { flag: 'wx', mode: 0o600 });
    list.files.push(...[file, roles?.file].filter(Boolean).map((f) => listed(dir, f)));
  }
  return list;
}

export const backup = (ns, folder) => take({ from: ns, folder, fetch: (dir) => fetchFrom(ns, dir) });

/** The dumps of a backup and the datastores of `ns`: `check` changes nothing, `putBack` replaces. `without`: the ones it has not; `notBack`: what does not come back. */
export function storesFor(ns, dir, list, kube = kubectl) {
  const there = storesOf(ns, kube), dumped = dumpsIn(list), both = dumped.filter((s) => there.includes(s));
  const give = (s, file, command) => withFile(path.join(dir, file), 'r', (stdin) => inStore(ns, s, command, { stdin, kube }));
  return {
    without: dumped.filter((s) => !there.includes(s)),
    notBack: notBack(both),
    check: () => { for (const s of both) give(s, STORES[s].file, STORES[s].read ?? STORES[s].tries); },
    putBack: () => {
      for (const s of both) {
        const { file, back, roles } = STORES[s];
        // First: what is in the dump may belong to them. An older backup has none.
        if (roles && list.files.some((f) => f.path === roles.file)) give(s, roles.file, roles.back);
        give(s, file, back);
      }
    },
  };
}
