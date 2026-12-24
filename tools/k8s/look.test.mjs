// `prod look` against a pod that is this test: what is said of a Fleet, and that nothing of the owner's is in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { ROOT } from './kube.mjs';
import { age, failuresIn, look, told } from './look.mjs';

const NOW = Date.parse('2030-01-01T12:00:00Z'), before = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const SHA = 'b'.repeat(40);
// Every private value has this in it.
const MINE = /private/i;
const FLEET = {
  hub: { release: SHA, releasing: false },
  nodes: [{ id: 'n1', name: 'docker', hostname: 'private-host', roots: ['/srv/private'], online: true, release: SHA, connectedAt: before(9), lastSeen: before(0.1) }, { id: 'n2', name: 'laptop', online: false, release: null, lastSeen: before(300) }],
  accounts: [{ id: 'a0', name: 'private', email: null }, { id: 'a1', name: 'private-account', email: 'private@example.com', configDir: '/private' }],
  sessions: [
    { id: 's1', nodeId: 'n1', accountId: 'a1', name: 'private plan', cwd: '/work/private', role: 'supervisor', state: 'idle', stateAt: before(4), updatedAt: before(1), lastPrompt: 'private words', lastMessage: 'private words', preview: 'private words' },
    { id: 's2', nodeId: 'n2', accountId: 'a1', name: 'a', cwd: '/private', role: 'worker', state: 'gate', gate: 'trust', updatedAt: before(200), pendingPermission: { tool: 'Bash', summary: 'private words' } },
    { id: 's3', nodeId: 'gone', accountId: 'a1', name: 'y', cwd: '/', role: 'worker', state: 'exited', updatedAt: before(30) },
    { id: 's4', nodeId: 'n1', accountId: 'a1', name: 'z', cwd: '/', role: 'worker', state: 'exited', updatedAt: before(61) },
  ],
};
const LYSICA = { name: 'Lysica', session: { id: 's1', name: 'private plan', lastMessage: 'private words' }, asleep: false, keeper: { state: 'awake', reason: null, lastError: null, nextTryAt: null }, lastReply: { text: 'private words' } };
const LOG = [
  ['59', '[fleet-hub] http://127.0.0.1:7300 · data=/private'], ['58', '[fleet-hub] SIGTERM: shutting down'],
  ['50', '[fleet-hub] POST /api/sessions/private-id/prompt failed: TypeError: private words'], ['50', '    at private (/private/x.ts:1:1)'],
  ['40', '[fleet-hub] POST /api/sessions/another/prompt failed: TypeError: other private words'],
  ['30', '[fleet-keeper] hub: release bbbbbbbbbbbb failed its canary: private; going back to aaaaaaaaaaaa'],
  ['20', '[fleet-hub] datastores: mongo is down: connect ECONNREFUSED private:27017 EPRIVATE'],
  ['15', '[fleet-hub] The persona file /srv/my private folder/persona.json could not be read'], ['12', '[fleet-hub] private-account of private@example.com is not logged in'],
  ['11', '[fleet-hub] plugins: github c1: read {"page":1,"errors":0,"refused":0}'], ['11', '[fleet-hub] plugins: slack c2: auth-failed: TypeError (private)'],
  ['10', 'TypeError: private words'], ['5', 'private words that are not logged by Fleet and failed'],
].map(([at, line]) => `${before(Number(at))} ${line}\n`).join('');

/** kubectl for a hub that answers with these; `asked`: what was asked of it. */
function cluster({ fleet = FLEET, lysica = LYSICA, answers = true, startedAt = before(600), log = LOG } = {}) {
  const asked = [];
  const kube = (args, o = {}) => {
    asked.push(args.slice(2).join(' '));
    if (args[2] === 'get') return JSON.stringify({ items: [{ metadata: { name: 'hub-old', deletionTimestamp: before(1) }, status: {} }, { metadata: { name: 'hub-0' }, status: { containerStatuses: [{ restartCount: 2, state: startedAt ? { running: { startedAt } } : { waiting: {} } }] } }] });
    if (args[2] === 'logs') { if (log === null) throw new Error('private'); return log; }
    // The pod's own script, in a process whose hub is in it: nothing goes over a network.
    const hub = `globalThis.fetch = async (url, o) => { if (${!answers} || o.method !== 'GET' || o.headers.authorization !== 'Bearer stand-in') throw new Error('private'); return Response.json(${JSON.stringify({ '/api/fleet': fleet, '/api/lysica': lysica })}[new URL(url).pathname]); };`;
    const r = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(hub)}`, ...args.slice(args.indexOf('--') + 2)], { input: o.input, cwd: ROOT, encoding: 'utf8', env: { ...process.env, FLEET_OWNER_TOKEN: 'stand-in' } });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout;
  };
  return { kube, asked };
}
async function says(o) {
  const said = [], { kube, asked } = cluster(o);
  const failed = await look('fleet-prod', { kube, say: (l) => said.push(l), now: NOW }).then(() => null, (e) => e.message);
  return { said, asked, failed };
}

test('a look says what runs, since when and what failed, and nothing that is the owner\'s own', async () => {
  const { said, asked, failed } = await says();
  assert.deepEqual([failed, said], [null, [
    'hub        bbbbbbbbbbbb',
    'computer   docker: online for 9 min, bbbbbbbbbbbb',
    'computer   laptop: OFFLINE, last contact 5 h ago, a checkout',
    'session    s1 supervisor on docker: idle for 4 min',
    'session    s3 worker on a computer that is gone: exited for 30 min',
    'session    s2 worker on laptop: gate (trust) for 3 h',
    'session    1 more ended over an hour ago',
    'Lysica     awake, session s1',
    'container  runs for 10 h, restarts: 2',
    'log        the last hour: 13 lines, 8 say that something failed',
    '           10 min ago: an error (TypeError)',
    '           11 min ago: plugins: slack c2: auth-failed (TypeError)',
    '           12 min ago: … of … is not logged in',
    '           15 min ago: The persona file …: an error',
    '           20 min ago: datastores: mongo is down (ECONNREFUSED)',
    '           30 min ago: release bbbbbbbbbbbb failed its canary',
    '           40 min ago, 2 times: POST /api/sessions… failed (TypeError)',
  ]]);
  assert.doesNotMatch(said.join('\n'), MINE);
  // It asks the pod for these three and changes nothing.
  assert.deepEqual(asked.map((a) => a.replace(/(-) look$/, '$1 LOOK')), ['get pod -l app=hub -o json', 'exec -i deploy/hub -- node --input-type=module - LOOK', 'logs hub-0 --since=1h --timestamps']);
});

test('what became of the hub, a task or a secret is said, not only its name', () => {
  const said = (names, ...lines) => failuresIn(lines.map((l) => `${before(1)} ${l}\n`).join(''), names).failures.map((f) => f.what);
  assert.deepEqual(said(['private plan'],
    '[fleet-keeper] hub: hub bbbbbbbbbbbb (pid 209) exited (killed by SIGKILL); restarting it', '[fleet-keeper] hub: hub bbbbbbbbbbbb (pid 210) exited (exit code 1); restarting it', '[fleet-keeper] hub: hub bbbbbbbbbbbb (pid 211) exited (exit code 1); restarting it',
    '[fleet-keeper] hub: hub bbbbbbbbbbbb (pid ?) could not be stopped: private', '[fleet-hub] task t12: spawn failed (private)', '[fleet-hub] task t12: the check could not run (private); it runs again on a later tick', '[fleet-hub] task 12: its worker is not stopped yet (private: node private is offline); it is asked again until it ends', '[fleet-hub] task 12: could not tell its worker the task (private: node private is offline)', '[fleet-hub] task t13: private words, not found',
    '[fleet-hub] vault: the secret my private: key cannot be decrypted (wrong-key)', '[fleet-hub] decision card 0f-1: private words failed', '[fleet-hub] weather casa-private: failed to open', '[fleet-hub] schedule private-habit: SqliteError: private words', '[fleet-hub] fatal error: Error: private'), [
    'hub bbbbbbbbbbbb exited (killed by SIGKILL)', 'hub bbbbbbbbbbbb exited (exit code 1)', 'hub bbbbbbbbbbbb could not be stopped', 'task t12: spawn failed', 'task t12: the check could not run', 'task 12: its worker is not stopped yet', 'task 12: could not tell its worker the task', 'task t13: an error', 'vault: the secret … cannot be decrypted',
    'decision card 0f-1: an error', 'weather …: an error', 'schedule …: an error (SqliteError)', 'fatal error']);
  // A hub that does not answer: why it does not start is said, and no other line, which may begin with a name.
  assert.deepEqual(said(undefined, '[fleet-hub] private: a folder that is not there', '[fleet-hub] the hub does not start until its domains file is right (docs/spec.md «Domains»)', '[fleet-hub] cannot listen: EADDRINUSE', '[fleet-hub] unhandled rejection: TypeError: private'),
    ['a line of the hub', 'the hub does not start until its domains file is right', 'cannot listen (EADDRINUSE)', 'unhandled rejection (TypeError)']);
});

test('why Lysica is not awake is said, and of an error only its kind', async () => {
  const her = async (keeper, more = {}) => (await says({ lysica: { ...LYSICA, session: null, keeper: { state: 'waiting', reason: null, lastError: null, nextTryAt: null, ...keeper }, ...more } })).said.find((l) => l.startsWith('Lysica'));
  assert.equal(await her({ reason: 'no computer is online' }), 'Lysica     NOT AWAKE (waiting): no computer is online');
  assert.equal(await her({ enabled: false }), 'Lysica     NOT AWAKE (waiting): Fleet is set not to keep her awake');
  assert.equal(await her({ state: 'asleep' }, { asleep: true }), 'Lysica     NOT AWAKE (asleep): the owner put her to sleep');
  assert.equal(await her({ reason: 'could not wake her; trying again soon', lastError: 'spawn /private/claude ENOENT', nextTryAt: before(-1) }), 'Lysica     NOT AWAKE (waiting): could not wake her; trying again soon; her last start failed (ENOENT), and is tried again');
});

test('a hub that does not answer, or whose container just started, is not passed off as well', async () => {
  const { said, failed } = await says({ answers: false, startedAt: null });
  assert.match(failed, /did not answer/);
  assert.deepEqual(said.slice(0, 2), ['container  DOES NOT RUN, restarts: 2', 'log        the last hour: 13 lines, 8 say that something failed'], 'its log is wanted all the more');
  assert.deepEqual(said.slice(2, 7), ['           10 min ago: an error (TypeError)', '           11 min ago, 3 times: a line of the hub (TypeError)', '           12 min ago, 2 times: a line of the hub', '           20 min ago: a line of the hub (ECONNREFUSED)', '           30 min ago: release bbbbbbbbbbbb failed its canary'], 'whose names nobody can tell now');
  assert.doesNotMatch(said.join('\n'), MINE);
  assert.ok((await says({ startedAt: before(3), log: '' })).said.includes('log        the last hour, from when the container started: 0 lines, none says that something failed'));
  assert.equal((await says({ log: null })).failed, 'its log could not be read');
  assert.equal((await says({ answers: false, log: null })).failed, 'the hub did not answer, and its log could not be read');
  await assert.rejects(look('fleet-prod', { kube: () => '{"items":[]}' }), /no pod of the hub/);
});

test('a long log is cut to its latest kinds, and says how many it left', async () => {
  const log = Array.from({ length: 25 }, (_, i) => `${before(50 - i)} [fleet-hub] thing n${i} failed\n`).join('');
  const { said } = await says({ log });
  assert.equal(said.at(-1), '           and 5 older kinds');
  assert.equal(said.filter((l) => /ago: thing/.test(l)).length, 20);
  assert.match(said.find((l) => /ago: thing/.test(l)), /26 min ago: thing n24 failed/);
});

test('times are in one unit, and one that cannot be read is said so', () => {
  assert.deepEqual([0, 1.9, 2, 119, 121, 60 * 47, 60 * 48].map((m) => age(before(m), NOW)), ['0 s', '114 s', '2 min', '119 min', '2 h', '47 h', '2 d']);
  assert.equal(age(undefined, NOW), 'an unknown time');
  assert.equal(age(before(-5), NOW), '0 s');
  assert.deepEqual(failuresIn('').lines, 0);
  assert.deepEqual(told({ hub: {}, computers: [], sessions: [], lysica: { state: 'waiting' } }, NOW), ['hub        a checkout', 'session    none', 'Lysica     NOT AWAKE (waiting): no reason given']);
});
