// A backup and a restore against a cluster that is a folder (backup.testkit.mjs): what is asked of the hub's pod and of the
// datastores, in which order, and what is left when a step fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stageHere } from './backup-in-pod.mjs';
import { fetchFrom, otherRoles, take } from './backup.mjs';
import { RELEASE, atRest, names, put, scratch, standIn } from './backup.testkit.mjs';
import { restore } from './restore.mjs';

const FROM = 'fleet-env-one', TO = 'fleet-env-two';
/** A hub with data at rest, in a stand-in cluster in `dir`/`name`. */
function fleet(dir, name, o) {
  const one = standIn(path.join(dir, name), o);
  atRest(null, one.at('/data/hub'));
  return one;
}
let day = 0; // a backup is named by its second
const backupOf = (one, folder) => take({ from: FROM, folder, fetch: (d) => fetchFrom(FROM, d, one.kube), say: () => {}, now: new Date(Date.UTC(2030, 0, ++day)) });
const inTmp = (one) => fs.readdirSync(one.at('/tmp'));

test('the copy a backup makes in the hub\'s pod is removed from it, also when fetching it fails', async (t) => {
  const dir = scratch(t), to = path.join(dir, 'to');
  const well = fleet(dir, 'well'), made = await backupOf(well, to);
  assert.ok(names(made).includes('hub/fleet.db'));
  assert.deepEqual([inTmp(well), well.did.filter((x) => /^removes/.test(x)).length], [[], 1]);
  const ill = fleet(dir, 'ill', { breaks: (what) => { if (what === 'copies') throw new Error('the connection was lost'); } });
  await assert.rejects(backupOf(ill, to), /the connection was lost/);
  assert.deepEqual(inTmp(ill), []);
  assert.deepEqual(fs.readdirSync(to), [path.basename(made)], 'and nothing of it is left on this computer');
  // A pod that names another folder is not believed: that one would be removed.
  const lies = { kube: (args, o) => (args.includes('stage') ? JSON.stringify({ ...JSON.parse(well.kube(args, o)), at: '/data/hub' }) : well.kube(args, o)) };
  const before = well.did.length;
  await assert.rejects(backupOf(lies, to), /not where it was told/);
  assert.equal(well.did.length, before);
});

test('a dump of Postgres is read to its end before it counts: one cut short is no backup', async (t) => {
  const dir = scratch(t), to = path.join(dir, 'to');
  await assert.rejects(backupOf(fleet(dir, 'cut', { postgres: 'rows' }), to), /the datastore postgres: unexpected end of file/);
  assert.deepEqual(fs.readdirSync(to), []);
  const made = await backupOf(fleet(dir, 'whole'), to);
  assert.deepEqual(names(made).filter((f) => !f.startsWith('hub/')), ['READ-ME.txt', 'backup.json', 'mongo.archive.gz', 'postgres.dump', 'postgres.roles.sql']);
  const text = fs.readFileSync(path.join(made, 'READ-ME.txt'), 'utf8');
  assert.match(text, /Postgres's other databases \(elsewhere\)/);
  assert.match(text, /leaves out the users of MongoDB/);
});

test('a pod whose disk is almost full gets no copy; one cut short an hour ago, or that fails, is removed from it', (t) => {
  const dir = scratch(t), tmp = path.join(dir, 'tmp'), data = atRest(null, path.join(dir, 'hub'));
  put(dir, 'keeper/hub.json', JSON.stringify({ current: RELEASE }));
  for (const [name, minutes] of [['fleet-backup-old', 61], ['fleet-backup-now', 59], ['of-another', 61]]) {
    put(tmp, `${name}/hub/fleet.db`, '');
    fs.utimesSync(path.join(tmp, name), new Date(), new Date(Date.now() - minutes * 60_000));
  }
  const bytes = names(data).reduce((sum, f) => sum + fs.statSync(path.join(data, f)).size, 0);
  const free = (n) => t.mock.method(fs, 'statfsSync', () => ({ bavail: n, bsize: 1 }));
  free(Math.floor(bytes * 1.5) - 1);
  assert.throws(() => stageHere(dir, tmp), /the pod's disk is almost full/);
  const rest = ['fleet-backup-now', 'of-another'];
  assert.deepEqual(fs.readdirSync(tmp).sort(), rest);
  free(Math.ceil(bytes * 1.5));
  const { at, release } = stageHere(dir, tmp);
  assert.equal(release, RELEASE, "the one its keeper runs, not the image's");
  assert.ok(names(at).includes('hub/fleet.db'));
  fs.rmSync(at, { recursive: true });
  free(bytes * 9);
  put(data, 'vault.db', '');
  assert.throws(() => stageHere(dir, tmp), /vault\.db does not open/);
  assert.deepEqual(fs.readdirSync(tmp).sort(), rest);
});

test('Postgres\'s users come back with a restore, each where it is not there yet; Fleet\'s own stays the one of its settings', () => {
  const hash = "PASSWORD 'SCRAM-SHA-256$4096:c2FsdA==$a:b'";
  const sql = ['\\restrict x', 'CREATE ROLE "a; fleet";', 'CREATE ROLE fleet;', `ALTER ROLE fleet WITH SUPERUSER LOGIN ${hash};`, 'CREATE ROLE fleet_reader;', `ALTER ROLE fleet_reader WITH LOGIN ${hash};`, "ALTER ROLE fleet SET statement_timeout TO '1h';", 'GRANT fleet_reader TO fleet GRANTED BY fleet;', ''];
  const once = (line) => `DO $fleet$ BEGIN ${line} EXCEPTION WHEN duplicate_object THEN NULL; END $fleet$;`;
  assert.deepEqual(otherRoles(sql.join('\n')).split('\n'), [sql[0], once(sql[1]), once(sql[4]), ...sql.slice(5)]);
});

test('a restore checks the hub\'s files and every dump before it replaces anything', async (t) => {
  const dir = scratch(t), from = await backupOf(fleet(dir, 'one'), path.join(dir, 'to')), said = [];
  put(dir, 'key', Buffer.alloc(32, 7));
  const target = (name, o) => { const two = fleet(dir, name, o); put(two.at('/data/hub'), 'persona.json', 'what was there'); return two; };
  const wrong = {
    'fleet.db is not what was copied': (what, to) => { if (what === 'copies' && fs.statSync(to).isDirectory()) fs.appendFileSync(path.join(to, 'fleet.db'), 'x'); },
    'the datastore postgres: unsupported version': (what) => { if (what === 'checks postgres') throw new Error('unsupported version'); },
    'the datastore mongo: it does not answer': (what) => { if (what === 'checks mongo') throw new Error('it does not answer'); },
  };
  for (const [why, breaks] of Object.entries(wrong)) {
    const two = target(why.replace(/\W/g, ''), { breaks });
    await assert.rejects(restore(TO, { from }, two.kube), (e) => e.message.startsWith('nothing was replaced: ') && e.message.includes(why), why);
    assert.deepEqual(two.did.filter((x) => !x.startsWith('checks')), [], why);
    assert.equal(fs.readFileSync(two.at('/data/hub/persona.json'), 'utf8'), 'what was there');
  }
  const two = target('well');
  t.mock.method(console, 'log', (line) => said.push(line));
  await restore(TO, { from, keyFile: path.join(dir, 'key') }, two.kube);
  assert.deepEqual(two.did, ['checks the hub', 'checks postgres', 'checks mongo', 'adds the roles of postgres', 'replaces postgres', 'replaces mongo', 'replaces the hub']);
  assert.equal(fs.readFileSync(two.at('/data/hub/persona.json'), 'utf8'), '{}');
  assert.deepEqual(fs.readFileSync(two.at('/data/hub/vault.key')), Buffer.alloc(32, 7));
  assert.match(two.given.roles, /CREATE ROLE research;/);
  assert.doesNotMatch(two.given.roles, /fleet-own/, "the password of Fleet's own user is that of the Fleet it goes to");
  assert.doesNotMatch(said.join('\n'), /not restored|stays closed/);
  // Where a datastore is missing, the rest comes back, and it is said.
  const less = target('less', { deployments: ['hub', 'mongo'] });
  await restore(TO, { from }, less.kube);
  assert.deepEqual(less.did, ['checks the hub', 'checks mongo', 'replaces mongo', 'replaces the hub']);
  assert.match(said.join('\n'), /not restored: postgres,[^]*the vault stays closed/);
});
