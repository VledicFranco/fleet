// For the backup's tests: a hub's data on plain folders, and a cluster that is one, as backup.mjs and restore.mjs see it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { check, filesIn, stageHere, swap } from './backup-in-pod.mjs';
import { STORES } from './backup.mjs';

export const RELEASE = 'a'.repeat(40);
export const KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => 200 - i));
export const put = (dir, file, bytes) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), bytes); };
export const names = (dir) => filesIn(dir).map((f) => f.file).sort();

/** This process says it runs on `platform`, until the test ends. */
export function on(t, platform) {
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  t.after(() => Object.defineProperty(process, 'platform', real));
  Object.defineProperty(process, 'platform', { ...real, value: platform });
}

/** The databases hubData left open. */
export const open = [];
/** A folder for one test, removed after it, once the databases left open in it are closed. */
export function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-backup-test-'));
  t.after(() => { for (const db of open.splice(0)) db.close(); });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

/** A hub's data folder as a running hub keeps it: its databases open, their last rows only in the -wal. */
export function hubData(dir, data = path.join(dir, 'data')) {
  fs.mkdirSync(data, { recursive: true });
  for (const [name, table] of [['fleet.db', 'events'], ['memory.db', 'episodes'], ['vault.db', 'secrets'], ['later.state', 'things']]) {
    const db = new DatabaseSync(path.join(data, name));
    open.push(db);
    db.exec(`PRAGMA journal_mode = WAL; CREATE TABLE ${table} (id INTEGER PRIMARY KEY, text TEXT); INSERT INTO ${table} (text) VALUES ('one'), ('two')`);
  }
  put(data, 'secrets.json', '{"nodeToken":"stand-in","cookieSecret":"stand-in-too"}');
  put(data, 'persona.json', '{}');
  put(data, 'lysica/media/0123456789abcdef.png', 'a picture');
  put(data, 'models/embedding.bin', 'large, and downloaded again');
  put(data, 'vault.key', KEY);
  return data;
}
/** The same, once the hub has ended: each database whole in its file, and nothing beside it. */
export function atRest(dir, data) {
  const at = hubData(dir, data);
  for (const db of open.splice(0)) db.close();
  return at;
}

const ROLES = `SET client_encoding = 'UTF8';
CREATE ROLE fleet;
ALTER ROLE fleet WITH SUPERUSER LOGIN PASSWORD 'SCRAM-SHA-256$fleet-own';
CREATE ROLE research;
ALTER ROLE research WITH LOGIN PASSWORD 'SCRAM-SHA-256$research-own';
`;

/**
 * kubectl, for a cluster whose hub's pod is the folder `pod` and whose datastores keep what they are given. `did`: what
 * was asked of it that a test looks at, in order; what starts with «replaces» changed something for good. `breaks(what)`
 * is asked before each, and may throw. A dump of Postgres ends in END, and what reads it to its end looks for that.
 */
export function standIn(dir, { deployments = ['hub', 'mongo', 'postgres'], postgres = 'rows END', breaks = () => {} } = {}) {
  const pod = path.join(dir, 'pod'), at = (p) => path.join(pod, p), did = [], given = {};
  let restarts = 0;
  put(pod, 'data/keeper/hub.json', JSON.stringify({ current: RELEASE }));
  fs.mkdirSync(at('/tmp'));
  const does = (what) => { did.push(what); breaks(what); };
  const inHub = {
    stage: () => { const s = stageHere(at('/data'), at('/tmp')); return JSON.stringify({ ...s, at: `/tmp/${path.basename(s.at)}`, pod: 'hub-0' }); },
    check: (folder) => { does('checks the hub'); check(at(folder)); return '{}'; },
    swap: (folder) => { does('replaces the hub'); swap(at(folder), at('/data/hub')); return JSON.stringify({ release: RELEASE }); },
    providers: () => '',
    status: () => '',
  };
  const shell = (script, input) => {
    if (script === 'kill 1') restarts++;
    const [, folder] = /^rm -rf (\S+) && mkdir -m 700 \1$/.exec(script) ?? [], [, file] = /^umask 077; cat > (\S+)$/.exec(script) ?? [], [, gone] = /^rm -rf (\/data\/restored)$/.exec(script) ?? [];
    if (folder) { fs.rmSync(at(folder), { recursive: true, force: true }); fs.mkdirSync(at(folder), { recursive: true }); }
    if (file) fs.writeFileSync(at(file), input);
    if (gone) fs.rmSync(at(gone), { recursive: true, force: true });
    if (script !== 'kill 1' && !folder && !file && !gone) throw new Error(`the stand-in knows no such script: ${script}`);
  };
  const inStore = (store, command, { stdin, out }) => {
    const { dump, others, read, tries, back, roles } = STORES[store], took = () => fs.readFileSync(stdin, 'latin1');
    if (command === dump) return void fs.writeSync(out, store === 'mongo' ? gzipSync('documents') : postgres);
    if (command === others) return 'elsewhere\n';
    if (command === roles?.dump) return ROLES;
    if (command === (read ?? tries)) { does(`checks ${store}`); if (read && !took().endsWith('END')) throw new Error('unexpected end of file'); return ''; }
    does(command === back ? `replaces ${store}` : command === roles?.back ? `adds the roles of ${store}` : `the stand-in knows no such command: ${command}`);
    given[command === back ? store : 'roles'] = took();
    return '';
  };
  const kube = ([, , verb, ...args], o = {}) => {
    if (verb === 'get') return JSON.stringify({ items: args[0] === 'deploy' ? deployments.map((name) => ({ metadata: { name } })) : [{ metadata: { name: 'hub-0' }, status: { containerStatuses: [{ ready: true, restartCount: restarts }] } }] });
    if (verb === 'cp') {
      const [from, to] = args.filter((a) => !a.startsWith('--')).map((a) => (a.startsWith('hub-0:') ? at(a.slice(6)) : path.join(o.cwd, a)));
      fs.cpSync(from, to, { recursive: true });
      return breaks('copies', to);
    }
    const dash = args.indexOf('--'), [who, [exe, ...rest]] = [args[dash - 1], args.slice(dash + 1)];
    if (exe === 'node') return inHub[rest[2]](rest[3]);
    if (exe === 'rm') { does(`removes ${rest[1]}`); return void fs.rmSync(at(rest[1]), { recursive: true }); }
    return who === 'hub-0' ? shell(rest[1], o.input) : inStore(who.replace('deploy/', ''), rest[1], o);
  };
  return { kube, did, given, at };
}
