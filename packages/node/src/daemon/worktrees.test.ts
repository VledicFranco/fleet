// Sessions' own worktrees as the daemon keeps them (N-7, ADR-025), against a real repository and a stand-in daemon: a
// spawn is listed until git has made or refused its worktree, what its start throws takes the worktree away, and it never
// waits behind a removal; a stop waits for a removal under way and ends no git that removes; a removed session's worktree
// is on record before anything of it is read, so one the last run left (being decided, decided only, or deleting) is said
// once at the next start for what it was, and let go, and one kept is let go only once said; a session whose claude
// still runs keeps it; and two removals in one repository run one after the other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionInfo, WorktreeFate } from '@fleet/protocol';
import { Worktrees, type WorktreesHost } from './worktrees.ts';

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean, what: string, ms = 30_000) => { for (const t = Date.now(); !ok(); await sleep(20)) if (Date.now() - t > ms) throw new Error(`timed out waiting for ${what}`); };

interface Bench {
  dir: string; repo: string; plain: string; w: Worktrees; log: string[]; said: Array<{ id: string; fate: WorktreeFate }>;
  /** A session in a new worktree of the repository, as the daemon would hold it. */
  session(name: string, files?: number): Promise<SessionInfo>;
}

async function bench(run: (b: Bench) => Promise<void>, over: (b: Pick<Bench, 'log'> & { w: () => Worktrees; file: string }) => Partial<WorktreesHost> = () => ({})): Promise<void> {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-worktrees-')));
  try {
    const work = path.join(dir, 'work');
    const repo = path.join(work, 'repo');
    const plain = path.join(work, 'plain');
    fs.mkdirSync(repo, { recursive: true });
    fs.mkdirSync(plain);
    git(repo, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-qm', 'first');
    const log: string[] = [];
    const said: Bench['said'] = [];
    let w: Worktrees | undefined;
    const host: WorktreesHost = {
      // What `npm ci` leaves may go with a clean, merged worktree: the owner's rule, built in (ADR-025).
      roots: [work], file: path.join(dir, 'removing.json'),
      mayWrite: () => { log.push('write'); return true; },
      sessions: () => [],
      claudeRuns: async () => false,
      said: (s, fate) => { said.push({ id: s.id, fate }); log.push(`said ${fate.fate}`); },
      saveEvents: () => { log.push('save'); },
      ...over({ log, w: () => w!, file: path.join(dir, 'removing.json') }),
    };
    w = new Worktrees(host);
    let n = 0;
    const session = async (name: string, files = 0): Promise<SessionInfo> => {
      const id = `${++n}`.padStart(8, '0');
      const made = await w!.make({ name }, repo, id, (m) => m);
      // What a session that ran `npm ci` leaves: ignored, rebuilt by one command, so it may go with the worktree.
      if (files) {
        fs.mkdirSync(path.join(made.cwd, 'node_modules', 'x'), { recursive: true });
        for (let i = 0; i < files; i++) fs.writeFileSync(path.join(made.cwd, 'node_modules', 'x', `${i}.js`), 'module.exports = 1;\n');
      }
      return { id, accountId: 'acc_1', name, cwd: made.cwd, worktree: made.info } as SessionInfo;
    };
    await run({ dir, repo, plain, w, log, said, session });
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
}

test('a spawn is listed until git has made or refused its worktree; one without the hub\'s id is named only; what its start throws takes the worktree away', () => bench(async ({ repo, plain, w }) => {
  const a = w.make({ name: 'one', spawnId: 'sp-1' }, repo, 'aaaaaaaa', (m) => ({ m, listed: [w.names(), w.spawnIds()] }));
  const b = w.make({}, plain, 'bbbbbbbb', () => 'never');
  assert.deepEqual([w.names(), w.spawnIds()], [['one', 'plain'], ['sp-1']]);
  await assert.rejects(b, /it needs a folder in a git repository/);
  const made = await a;
  assert.ok(!made.listed[0].includes('one') && made.listed[1].length === 0, 'its session starts once git is done: it is no longer under way');
  assert.deepEqual([w.names(), w.spawnIds()], [[], []]);
  const c = w.make({ name: 'two' }, repo, 'cccccccc', () => { throw new Error('node session cap reached (1)'); });
  await assert.rejects(c, /^Error: node session cap reached \(1\)$/);
  assert.equal(git(repo, 'branch', '--format=%(refname:short)').split('\n').sort().join(' '), `${made.m.info.branch} main`, 'its worktree and branch went');
  assert.equal(git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length, 2);
}));

/** What removing.json says now: each entry's path and phase. */
const onRecord = (file: string): Array<{ path: string; phase?: string }> => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []);

let stopped: Promise<void> | null = null;
test('a stop waits for a removal under way and ends no git that removes', () => bench(async ({ dir, repo, w, log, said, session }) => {
  const s = await session('one', 300);
  log.length = 0;
  assert.equal((await w.settle(s))?.fate, 'removing');
  await until(() => stopped !== null, 'the removal to begin');
  await stopped;
  log.push('stopped');
  assert.deepEqual(log, ['write', 'write', 'write', 'said removed', 'save', 'write', 'stopped'], 'noted as its session went, decided at the answer; the stop came as the deleting began, and waited for it');
  assert.deepEqual(said.map((x) => x.fate.fate), ['removed']);
  assert.equal(fs.existsSync(s.cwd), false);
  assert.equal(git(repo, 'branch', '--format=%(refname:short)'), 'main');
  assert.equal(fs.existsSync(path.join(dir, 'removing.json')), false, 'let go once said');
}, ({ log, w }) => ({
  // The third write marks the deleting begun, just before Fleet and git delete anything: the node stops right then.
  mayWrite: () => { log.push('write'); if (!stopped && log.length === 3) stopped = w().end(); return true; },
})));

test('N-7 AC-3: a node killed between the answer and git: the next start says it stays', () => bench(async ({ dir, w, said, session }) => {
  const s = await session('one');
  const file = path.join(dir, 'removing.json');
  // The repository's removals are held up (another under way): the answer comes, and nothing is deleted yet.
  let release!: () => void;
  void (w as unknown as { turn: (repo: string, work: () => Promise<void>) => Promise<void> }).turn(s.worktree!.repo, () => new Promise<void>((r) => { release = r; }));
  assert.equal((await w.settle(s))?.fate, 'removing');
  assert.deepEqual(onRecord(file).map((r) => [r.path, r.phase]), [[s.worktree!.path, 'decided']], 'on record before the answer');
  assert.deepEqual(w.removals(), [s.worktree!.branch], 'an update waits for it from here on');
  // Killed now: what the next start reads is this file, as it is.
  const kept = fs.readFileSync(file, 'utf8');
  const next = new Worktrees({ roots: [], file, mayWrite: () => true, sessions: () => [], claudeRuns: async () => false, said: (x, fate) => said.push({ id: x.id, fate }), saveEvents: () => {} });
  next.load();
  assert.deepEqual(said.at(-1), { id: s.id, fate: { path: s.worktree!.path, branch: s.worktree!.branch, fate: 'kept', tip: s.worktree!.base, reason: `the node stopped before anything of it was deleted; it stays in ${s.worktree!.path}, and its branch ${s.worktree!.branch} too` } });
  assert.ok(fs.existsSync(s.cwd), 'and it does');
  // The first node, had it lived, goes on: restore its file and let the queue go.
  fs.writeFileSync(file, kept);
  release();
  await until(() => said.some((x) => x.id === s.id && x.fate.fate === 'removed'), 'the removal');
  assert.deepEqual(w.removals(), [], 'said: nothing more for an update to wait for');
}));

/** Lets the bench's decisions go on: until then they wait for the look at whether the session's claude still runs. */
let decide!: () => void;
const deciding = new Promise<void>((r) => { decide = r; });
test('N-7 AC-3: a node killed while it decides: the next start says it stays, and meanwhile an update waits for it', () => bench(async ({ dir, w, log, said, session }) => {
  const s = await session('one');
  const file = path.join(dir, 'removing.json');
  w.seen({ ...s, pid: 4242 });
  const answer = w.settle(s);
  // Nothing of it is read yet (its claude is being looked for), and it is on record already.
  assert.deepEqual(onRecord(file).map((r) => [r.path, r.phase]), [[s.worktree!.path, 'deciding']]);
  assert.deepEqual(w.removals(), [s.worktree!.branch], 'an update waits for it from here on');
  // Killed now: what the next start reads is this file, as it is.
  const kept = fs.readFileSync(file, 'utf8');
  const next = new Worktrees({ roots: [], file, mayWrite: () => true, sessions: () => [], claudeRuns: async () => false, said: (x, fate) => said.push({ id: x.id, fate }), saveEvents: () => {} });
  next.load();
  assert.deepEqual(said.at(-1), { id: s.id, fate: { path: s.worktree!.path, branch: s.worktree!.branch, fate: 'kept', reason: `the node stopped before anything of it was deleted; it stays in ${s.worktree!.path}, and its branch ${s.worktree!.branch} too` } });
  assert.ok(fs.existsSync(s.cwd), 'and it does');
  // The first node, had it lived, goes on: restore its file and let the decision go.
  fs.writeFileSync(file, kept);
  decide();
  assert.equal((await answer)?.fate, 'removing');
  await until(() => said.some((x) => x.id === s.id && x.fate.fate === 'removed'), 'the removal');
  assert.deepEqual([w.removals(), onRecord(file)], [[], []], 'said: nothing more on record, nor for an update to wait for');
  // One the decision keeps is let go too, once its event is written down.
  const used = await session('two');
  fs.writeFileSync(path.join(used.cwd, 'work.txt'), 'not committed');
  log.length = 0;
  assert.deepEqual(await w.settle(used), { path: used.worktree!.path, branch: used.worktree!.branch, fate: 'kept', reason: 'it has 1 new file', tip: used.worktree!.base });
  assert.deepEqual(log, ['write', 'said kept', 'save', 'write']);
  assert.deepEqual([w.removals(), onRecord(file)], [[], []]);
}, () => ({ claudeRuns: async () => { await deciding; return false; } })));

test('a spawn never waits behind a removal in its repository', () => bench(async ({ repo, w, session }) => {
  let release!: () => void;
  // The key the removals of this repository queue under: its main checkout as a worktree records it.
  const held = (w as unknown as { turn: (repo: string, work: () => Promise<void>) => Promise<void> }).turn((await session('first')).worktree!.repo, () => new Promise<void>((r) => { release = r; }));
  // The 20 s bound is cleared once the race is over: left running it would hold the file's process past its last test.
  let bound: NodeJS.Timeout | undefined;
  const made = await Promise.race([w.make({ name: 'next' }, repo, 'dddddddd', (m) => m), new Promise<null>((r) => { bound = setTimeout(() => r(null), 20_000); })]);
  clearTimeout(bound);
  assert.ok(made, 'its worktree was made while a removal held the repository');
  assert.equal(git(made.info.path, 'rev-parse', '--abbrev-ref', 'HEAD'), made.info.branch);
  release();
  await held;
}));

test('a removal cut short by the node\'s end is reported at the next start for what it was, and let go', () => bench(async ({ dir, plain, w, log, said }) => {
  const file = path.join(dir, 'removing.json');
  const left = path.join(plain, 'half');
  fs.mkdirSync(left);
  const gone = path.join(plain, 'whole');
  const whole = path.join(plain, 'untouched');
  fs.mkdirSync(whole);
  const old = path.join(plain, 'old');
  fs.mkdirSync(old);
  fs.writeFileSync(file, JSON.stringify([
    { sessionId: 's-1', accountId: 'acc_1', path: left, branch: 'fleet/half-00000001', tip: 'a'.repeat(40), phase: 'removing' },
    { sessionId: 's-2', accountId: 'acc_1', path: gone, branch: 'fleet/whole-00000002', phase: 'removing' },
    { sessionId: 's-3', accountId: 'acc_1', path: whole, branch: 'fleet/untouched-00000003', phase: 'decided' },
    // Written before phases: its deleting may have begun.
    { sessionId: 's-4', accountId: 'acc_1', path: old, branch: 'fleet/old-00000004' },
  ]));
  w.load();
  assert.deepEqual(said, [
    { id: 's-1', fate: { path: left, branch: 'fleet/half-00000001', fate: 'partly', tip: 'a'.repeat(40), reason: `the node stopped while it was removed, and git may have gone on removing it: what is left of it, if anything, is in ${left}, and its branch fleet/half-00000001 stays` } },
    { id: 's-2', fate: { path: gone, branch: 'fleet/whole-00000002', fate: 'removed', reason: 'its folder is gone, and the node stopped before it said so; its branch fleet/whole-00000002 may stay' } },
    { id: 's-3', fate: { path: whole, branch: 'fleet/untouched-00000003', fate: 'kept', reason: `the node stopped before anything of it was deleted; it stays in ${whole}, and its branch fleet/untouched-00000003 too` } },
    { id: 's-4', fate: { path: old, branch: 'fleet/old-00000004', fate: 'partly', reason: `the node stopped while it was removed, and git may have gone on removing it: what is left of it, if anything, is in ${old}, and its branch fleet/old-00000004 stays` } },
  ]);
  assert.deepEqual(log, ['said partly', 'said removed', 'said kept', 'said partly', 'save', 'write'], 'the events are written before the list lets go of them');
  assert.equal(fs.existsSync(file), false);
  assert.ok(fs.existsSync(left), 'no git runs on it again: what is left stays for the owner');
  w.load();
  assert.equal(said.length, 4, 'said once');
  fs.writeFileSync(file, 'not json');
  w.load();
  assert.deepEqual([said.length, fs.existsSync(file)], [4, false], 'an unreadable list is dropped, not fatal');
}));

/** Each removal said, with the other removals whose deleting had begun by then (removing.json, read as it is said). */
const saidWith: Array<{ id: string; others: string[] }> = [];
test('two removals in one repository run one after the other', () => bench(async ({ dir, w, session }) => {
  const heavy = await session('heavy', 400);
  const light = await session('light');
  const answers = await Promise.all([w.settle(heavy), w.settle(light)]);
  assert.deepEqual(answers.map((a) => a?.fate), ['removing', 'removing']);
  await until(() => saidWith.length === 2, 'both removals');
  // When each is said, no other one's deleting has begun: each is removed and said before the next one starts.
  assert.deepEqual(saidWith.map((x) => x.others), [[], []]);
  assert.deepEqual(saidWith.map((x) => x.id).sort(), [heavy.id, light.id].sort());
  assert.ok(!fs.existsSync(heavy.cwd) && !fs.existsSync(light.cwd));
  assert.equal(fs.existsSync(path.join(dir, 'removing.json')), false);
}, ({ file }) => ({
  said: (s, fate) => { saidWith.push({ id: s.id, others: onRecord(file).filter((r) => r.phase === 'removing' && r.path !== fate.path).map((r) => r.path) }); },
})));

/** Each look at whether a removed session's claude still runs: its session and pid. */
const looked: Array<[string, number]> = [];
test('N-7 AC-3: a removed session whose claude still runs keeps its worktree, and says so; once it has ended, the same clean one goes', () => bench(async ({ w, said, session }) => {
  const s = await session('alive');
  w.seen({ ...s, pid: 4242 });
  assert.deepEqual(await w.settle(s), { path: s.worktree!.path, branch: s.worktree!.branch, fate: 'kept', reason: 'its claude (pid 4242) still runs', tip: s.worktree!.base });
  assert.deepEqual(looked, [[s.id, 4242]], 'asked of that session\'s last claude');
  assert.deepEqual(said.map((x) => [x.id, x.fate.fate]), [[s.id, 'kept']]);
  assert.ok(fs.existsSync(s.cwd), 'clean and untouched, it stays: only its claude keeps it');
  const t = await session('ended');
  w.seen({ ...t, pid: 4343 });
  assert.equal((await w.settle(t))?.fate, 'removing');
  await until(() => said.some((x) => x.id === t.id && x.fate.fate === 'removed'), 'the removal');
  assert.deepEqual(looked.at(-1), [t.id, 4343]);
}, () => ({ claudeRuns: async (id, pid) => { looked.push([id, pid]); return pid === 4242; } })));
