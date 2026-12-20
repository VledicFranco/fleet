// A Claude Code this Fleet does not know (O-3): when the gate reads the version, what it refuses, and through the real
// Daemon with a stub PTY, what happens to the sessions a start would resume and to a release's canary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NodeToHub, SessionInfo } from '@fleet/protocol';
import type { PtyExit, PtyOptions, PtyProcess } from '@fleet/terminal';
import { loadState, saveState, type PersistedSession } from '../store/index.ts';
import { ClaudeGate, type ClaudeProbe } from './claude-gate.ts';
import { Daemon, type DaemonConfig } from './daemon.ts';
import { dispatchRpc } from './rpc.ts';

/** A `claude` whose version and file the test changes; `reads` counts how often it was run. */
function program(version: string | null) {
  const p = { version, stamp: 'one' as string | null, reads: 0, slow: undefined as Promise<void> | undefined };
  const probe: ClaudeProbe = { version: async () => { p.reads++; await p.slow; return p.version; }, stamp: () => p.stamp };
  return { p, probe };
}

test('the version is read once, and again only when the program changed: an update to an unknown major blocks, one back unblocks', async () => {
  const { p, probe } = program('2.1.999');
  const said: Array<[string, unknown]> = [];
  const g = new ClaudeGate('claude', [], (e) => { said.push(e ? [e.kind, e.data.version] : ['first', g.version]); }, probe);
  await g.check();
  assert.equal(g.ready(), undefined, 'nothing changed: a start does not wait');
  assert.deepEqual([g.version, p.reads, said], ['2.1.999', 1, [['first', '2.1.999']]], 'the first reading is no event');
  Object.assign(p, { version: '3.0.0', stamp: 'two' });
  await assert.rejects(async () => g.ready(), /^Error: Claude Code 3\.0\.0 is blocked: /);
  assert.throws(() => g.ready(), /is blocked/);
  assert.equal(p.reads, 2);
  Object.assign(p, { version: '2.2.0', stamp: 'three' });
  await g.ready();
  assert.deepEqual(said.slice(1), [['node.claude.blocked', '3.0.0'], ['node.claude.changed', '2.2.0']]);
});

test('a version that could not be read refuses nothing and is asked again; what was known stands meanwhile', async () => {
  const { p, probe } = program(null);
  const g = new ClaudeGate('claude', [], () => {}, probe);
  await g.check();
  assert.equal(g.ready(), undefined, 'a start does not wait for it again');
  await g.check();
  assert.deepEqual([g.version, p.reads], [null, 2]);
  p.version = '3.0.0';
  await g.check();
  assert.throws(() => g.ready(), /is blocked/);
  Object.assign(p, { version: null, stamp: 'half an update' });
  await assert.rejects(async () => g.ready(), /is blocked/, 'no answer is no proof that it went back');
  p.stamp = null;
  assert.throws(() => g.ready(), /is blocked/);
});

test('a major the owner accepted is not blocked', async () => {
  const { probe } = program('3.4.0');
  const g = new ClaudeGate('claude', [3], (e) => assert.equal(e, null, 'no news'), probe);
  await g.check();
  g.ready();
  assert.equal(g.version, '3.4.0');
});

// ---------------------------------------------------------------- through the daemon
function daemon(version: string | null, o: { dir?: string; sessions?: PersistedSession[]; cfg?: Partial<DaemonConfig> } = {}) {
  const dir = o.dir ?? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-claude-gate-')));
  const claude = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
  fs.writeFileSync(claude, '', { mode: 0o755 });
  const file = path.join(dir, 'state.json');
  const accounts = ['acc_1', 'acc_2'].map((id) => ({ id, nodeId: 'node_t', name: id, configDir: path.join(dir, id), status: 'ready' as const }));
  for (const a of accounts) fs.mkdirSync(a.configDir, { recursive: true });
  if (o.sessions) saveState(file, { nodeId: 'node_t', accounts, sessions: o.sessions });
  const spawned: PtyOptions[] = [];
  const ends: Array<(exitCode: number) => void> = [];
  const spawner = (opts: PtyOptions): PtyProcess => {
    spawned.push(opts);
    const exits: Array<(e: PtyExit) => void> = [];
    let exit: PtyExit | null = null;
    const end = (exitCode: number) => { if (!exit) { exit = { exitCode }; for (const cb of exits) cb(exit); } };
    ends.push(end);
    return { pid: 2 ** 30 + spawned.length, get exit() { return exit; }, write() {}, resize() {}, kill: () => end(0), onData: () => () => {}, onExit: (cb) => { exits.push(cb); return () => {}; } };
  };
  const d = new Daemon({ name: 't', dataDir: dir, hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [dir], claudeBin: claude, maxSessions: 8, version: '0', ...o.cfg }, spawner);
  d.accounts.refresh = async (id) => accounts.find((a) => a.id === id)!;
  const { p, probe } = program(version);
  (d as unknown as { claude: { probe: ClaudeProbe } }).claude.probe = probe;
  const sent: NodeToHub[] = [];
  (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => sent.push(m);
  const resume = () => (d as unknown as { resumeWaiting(): void }).resumeWaiting();
  /** The 15 s look, and what follows from it. */
  const look = async () => { await (d as unknown as { claude: ClaudeGate }).claude.check(); await new Promise((r) => setTimeout(r, 5)); };
  const events = () => sent.flatMap((m) => (m.t === 'event' ? [m.event] : []));
  return { dir, file, d, p, spawned, ends, sent, events, resume, look, drop: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const saved = (cwd: string, more: Partial<PersistedSession> = {}): PersistedSession =>
  ({ info: { id: 's1', nodeId: 'node_t', accountId: 'acc_1', name: 'w', role: 'worker', state: 'idle', cwd, cols: 80, rows: 24 } as SessionInfo, extras: { appendSystemPrompt: 'keep me' }, ...more });

test('blocked at the start: the node comes up, resumes nothing, says why, and keeps the sessions for a start that knows the version', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-claude-gate-')));
  const a = daemon('3.0.0', { dir, sessions: [saved(dir)] });
  try {
    await a.d.start();
    assert.equal(a.spawned.length, 0);
    assert.equal(a.d.sessions.get('s1')!.info.state, 'exited');
    const failed = a.events().find((e) => e.kind === 'session.start.failed');
    assert.match(String(failed?.data.error), /Claude Code 3\.0\.0 is blocked/);
    assert.ok(a.events().some((e) => e.kind === 'node.claude.blocked'));
    for (const [method, params] of [
      ['session.spawn', { accountId: 'acc_1', cwd: dir }], ['session.revive', { sessionId: 's1' }], ['session.handoff', { sessionId: 's1', toAccountId: 'acc_2' }],
      ['account.login', { accountId: 'acc_1' }], ['account.probe', { accountId: 'acc_1' }],
    ] as const) await assert.rejects(dispatchRpc(a.d, method, params), /is blocked/, method);
    await a.d.shutdown();
    const kept = loadState(a.file).sessions[0];
    assert.deepEqual([kept.info.state, kept.waiting, kept.extras], ['idle', true, { appendSystemPrompt: 'keep me' }]);

    const b = daemon('3.0.0', { dir, cfg: { claudeMajors: [3] } });
    await b.d.start();
    assert.equal(b.spawned.length, 1, 'accepted by the owner: the session is back');
    await b.d.shutdown();
    assert.equal(loadState(b.file).sessions[0].waiting, undefined);
  } finally { a.drop(); }
});

test('a session that waited and was started again since is saved as it is, however it ended', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-claude-gate-')));
  const a = daemon('3.0.0', { dir, sessions: [saved(dir)] });
  try {
    await a.d.start();
    Object.assign(a.p, { version: '2.1.999', stamp: 'two' });
    await dispatchRpc(a.d, 'session.revive', { sessionId: 's1' });
    assert.equal(a.spawned.length, 1);
    a.d.sessions.get('s1')!.set({ state: 'exited', exitCode: 1 });
    await a.d.shutdown();
    assert.equal(loadState(a.file).sessions[0].info.state, 'exited');
  } finally { a.drop(); }
});

test('killed while it waits, it stays down; handed off since and crashed, it is saved as exited', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-claude-gate-')));
  const a = daemon('3.0.0', { dir, sessions: [saved(dir), saved(dir, { info: { ...saved(dir).info, id: 's2' } })] });
  try {
    await a.d.start();
    await dispatchRpc(a.d, 'session.kill', { sessionId: 's1' });
    Object.assign(a.p, { version: '2.1.999', stamp: 'two' });
    await dispatchRpc(a.d, 'session.handoff', { sessionId: 's2', toAccountId: 'acc_2' });
    assert.equal(a.d.sessions.get('s1')!.pty, null, 'the kill stands when the block lifts');
    a.ends.at(-1)!(1);
    await a.d.shutdown();
    assert.deepEqual(loadState(a.file).sessions.map((s) => [s.info.state, s.waiting]), [['exited', undefined], ['exited', undefined]]);
  } finally { a.drop(); }
});

test('the block lifts while the node runs: what waited comes back at once, and the next start finds nothing waiting', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-claude-gate-')));
  const a = daemon('3.0.0', { dir, sessions: [saved(dir)] });
  try {
    await a.d.start();
    Object.assign(a.p, { version: '2.1.999', stamp: 'two' });
    await a.look();
    assert.equal(a.spawned.length, 1);
    assert.ok(a.events().some((e) => e.kind === 'session.revived'));
    await a.d.shutdown();
    assert.equal(loadState(a.file).sessions[0].waiting, undefined);
  } finally { a.drop(); }
});

test('what waited comes back only while its browser profile is free: it waits for the session that has it, never runs beside it', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-claude-gate-')));
  const onProfile = (id: string, more: Partial<PersistedSession> = {}) => saved(dir, { info: { ...saved(dir).info, id, name: id, browser: { profile: 'P' } }, ...more });
  const a = daemon('2.1.999', { dir, sessions: [onProfile('s1', { waiting: true }), onProfile('s2')] });
  try {
    await a.d.start();
    const failed = () => a.events().filter((e) => e.kind === 'session.start.failed').map((e) => e.data.error);
    assert.ok(a.d.sessions.get('s2')!.pty && a.spawned.length === 1, 'the one that ran last keeps the profile');
    a.resume();
    assert.ok(failed().length === 1 && /browser profile P is in use/.test(String(failed()[0])), 'said once');
    await dispatchRpc(a.d, 'session.kill', { sessionId: 's2' });
    a.resume();
    assert.ok(a.d.sessions.get('s1')!.pty, 'its turn');
    await a.d.shutdown();
  } finally { a.drop(); }
});

test('an account read as logged out while blocked: its sessions wait for the login too, and are not lost', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-claude-gate-')));
  const a = daemon('3.0.0', { dir, sessions: [saved(dir)] });
  try {
    await a.d.start();
    const acc = a.d.accounts.must('acc_1');
    a.d.accounts.load([{ ...acc, status: 'needs-login' }]);
    Object.assign(a.p, { version: '2.1.999', stamp: 'two' });
    await a.look();
    assert.equal(a.spawned.length, 0);
    await a.d.shutdown();
    assert.deepEqual([loadState(a.file).sessions[0].info.state, loadState(a.file).sessions[0].waiting], ['idle', true]);
    const b = daemon('2.1.999', { dir });
    b.d.accounts.load([{ ...acc, status: 'needs-login' }]);
    await b.d.start();
    b.d.accounts.load([{ ...acc, status: 'ready' }]);
    b.resume();
    assert.equal(b.spawned.length, 1, 'logged in since');
    await b.d.shutdown();
  } finally { a.drop(); }
});

test('what waited for a blocked version goes on waiting while the version cannot be read; other sessions are resumed', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-claude-gate-')));
  const a = daemon(null, { dir, sessions: [saved(dir, { waiting: true }), saved(dir, { info: { ...saved(dir).info, id: 's2' } })] });
  try {
    await a.d.start();
    assert.deepEqual([!!a.d.sessions.get('s1')!.pty, !!a.d.sessions.get('s2')!.pty], [false, true]);
    a.p.version = '2.1.999';
    await a.look();
    assert.ok(a.d.sessions.get('s1')!.pty);
    await a.d.shutdown();
  } finally { a.drop(); }
});

test('the hub hears of the block with the hello, before the sessions that are down', async () => {
  const a = daemon('3.0.0');
  try {
    await a.d.start();
    const order: string[] = [];
    (a.d as unknown as { outbox: { send(m: NodeToHub): void } }).outbox.send = (m) => { order.push(m.t); };
    delete (a.d as unknown as { send?: unknown }).send; // the stub: from here the real one
    (a.d as unknown as { onHubOpen(): void }).onHubOpen();
    assert.deepEqual(order.slice(0, 3), ['hello', 'node.claude', 'inventory']);
    await a.d.shutdown();
  } finally { a.drop(); }
});

test('a session that had ended and is killed while its revive or handoff waits for the version stays ended', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-claude-gate-')));
  const ended = (id: string) => saved(dir, { info: { ...saved(dir).info, id, state: 'exited' } });
  const a = daemon('2.1.1', { dir, sessions: [ended('s1'), ended('s2')] });
  try {
    await a.d.start();
    let answer = () => {};
    a.p.slow = new Promise<void>((r) => { answer = r; });
    Object.assign(a.p, { version: '2.1.2', stamp: 'two' });
    const refused = [
      assert.rejects(dispatchRpc(a.d, 'session.revive', { sessionId: 's1' }), /was stopped meanwhile/),
      assert.rejects(dispatchRpc(a.d, 'session.handoff', { sessionId: 's2', toAccountId: 'acc_2' }), /was stopped during the handoff/),
      assert.rejects(dispatchRpc(a.d, 'session.revive', { sessionId: 'nobody' })),
    ];
    for (const sessionId of ['s1', 's2']) await dispatchRpc(a.d, 'session.kill', { sessionId });
    answer();
    await Promise.all(refused);
    assert.equal(a.spawned.length, 0);
    await a.d.shutdown();
  } finally { a.drop(); }
});

test('a session killed while a handoff waits for the version is not brought back', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-claude-gate-')));
  const a = daemon('2.1.1', { dir, sessions: [saved(dir)] });
  try {
    await a.d.start();
    let answer = () => {};
    a.p.slow = new Promise<void>((r) => { answer = r; });
    Object.assign(a.p, { version: '2.1.2', stamp: 'two' });
    const moved = assert.rejects(dispatchRpc(a.d, 'session.handoff', { sessionId: 's1', toAccountId: 'acc_2' }), /was stopped during the handoff/);
    await dispatchRpc(a.d, 'session.kill', { sessionId: 's1' });
    answer();
    await moved;
    assert.deepEqual([a.spawned.length, a.d.sessions.get('s1')!.info.state], [1, 'exited']);
    await a.d.shutdown();
  } finally { a.drop(); }
});

test('a canary: a release that blocks sessions the one before ran is rolled back; one that only finds them waiting is kept, and they go on waiting', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-claude-gate-')));
  const down = daemon('3.0.0', { dir, sessions: [saved(dir)], cfg: { onTrial: true, release: 'b'.repeat(40) } });
  try {
    const health = (d: Daemon) => { (d as unknown as { link: { connected: boolean } }).link.connected = true; return d.health(); };
    await down.d.start();
    assert.equal(health(down.d).ok, false, 'it would take a running session down');
    await down.d.shutdown();
    assert.equal(loadState(down.file).sessions[0].info.state, 'idle', 'the release before resumes it');

    const way = daemon('3.0.0', { dir, cfg: { onTrial: true, release: 'd'.repeat(40), claudeMajors: [3] } });
    await way.d.start();
    assert.equal(health(way.d).ok, true, 'it accepts the version, and what waited runs');
    way.ends[0](1);
    assert.equal(health(way.d).ok, false, 'one it brought back died: not committed');
    await way.d.shutdown();
    assert.deepEqual([loadState(way.file).sessions[0].info.state, loadState(way.file).sessions[0].waiting], ['idle', true], 'and not lost');

    const same = daemon('3.0.0', { dir, cfg: { onTrial: true, release: 'c'.repeat(40) } });
    await same.d.start();
    assert.equal(health(same.d).ok, true, 'it was waiting before this release');
    same.d.updateSettled({ release: 'c'.repeat(40), committed: true, previous: null });
    await same.d.shutdown();
    const kept = loadState(same.file).sessions[0];
    assert.deepEqual([kept.info.state, kept.waiting], ['idle', true]);
  } finally { down.drop(); }
});

test('Claude Code updates itself while sessions run: they go on, a handoff is refused before it stops one, and the hub hears', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-claude-gate-')));
  const a = daemon('2.1.999', { dir, sessions: [saved(dir)] });
  try {
    await a.d.start();
    assert.equal(a.spawned.length, 1);
    Object.assign(a.p, { version: '3.0.0', stamp: 'two' });
    await assert.rejects(dispatchRpc(a.d, 'session.handoff', { sessionId: 's1', toAccountId: 'acc_2' }), /is blocked/);
    assert.ok(a.d.sessions.get('s1')!.pty, 'still running');
    const last = a.sent.filter((m) => m.t === 'node.claude').at(-1);
    assert.ok(last?.t === 'node.claude' && last.version === '3.0.0' && /is blocked/.test(last.blocked!));
    await a.d.shutdown();
  } finally { a.drop(); }
});
