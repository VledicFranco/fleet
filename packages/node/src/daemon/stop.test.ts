// N-14: what the node answers and shows once a stop is over, through the real Daemon. A process that nothing ends is a stub, since
// no system has one to order; the one that ignores the hang-up is real, in a real terminal, on Windows too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccountInfo, NodeToHub } from '@fleet/protocol';
import { isAlive, nodePtySpawner, type PtyExit, type PtyOptions, type PtyProcess } from '@fleet/terminal';
import { AccountBook, type AccountHost } from './account-book.ts';
import { Daemon } from './daemon.ts';
import { dispatchRpc, rpcAnswer } from './rpc.ts';

interface Stub extends PtyProcess { account: string; asked: string[]; obeys: boolean; end(): void }

/** A process that ends only where it `obeys`. Pids past any real one: a stop looks its pid up on the real computer. */
function stubs() {
  const all: Stub[] = [];
  const spawner = (o: PtyOptions): PtyProcess => {
    const exits = new Set<(e: PtyExit) => void>();
    let exit: PtyExit | null = null;
    const p: Stub = {
      account: path.basename(o.env.CLAUDE_CONFIG_DIR ?? ''), asked: [], obeys: false, pid: 2 ** 24 + all.length, get exit() { return exit; }, write() {}, resize() {},
      kill(s = '') { p.asked.push(s); if (p.obeys) p.end(); },
      onData: () => () => {}, onExit: (cb) => { exits.add(cb); return () => { exits.delete(cb); }; },
      end() { exit ??= { exitCode: 0 }; for (const cb of [...exits]) cb(exit); },
    };
    all.push(p);
    return p;
  };
  return { all, spawner };
}

function fixture(spawner: (o: PtyOptions) => PtyProcess) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-stop-'))), work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const d = new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [work], claudeBin: process.execPath, maxSessions: 8, version: '0' }, spawner);
  d.nodeId = 'node_t';
  d.accounts.load(['acc_1', 'acc_2'].map((id) => ({ id, nodeId: 'node_t', name: id, configDir: path.join(dir, id), status: 'ready', usage: null, adopted: false }) as AccountInfo));
  const events: Array<{ kind: string; data: unknown }> = [];
  (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => { if (m.t === 'event') events.push({ kind: m.event.kind, data: m.event.data }); };
  /** What the hub is sent for a call of its own. */
  const answer = (method: 'session.kill' | 'session.handoff', params: object) => rpcAnswer(1, () => dispatchRpc(d, method, params as never), () => {}, () => {});
  const exits = () => events.filter((e) => e.kind === 'session.exited').map((e) => e.data);
  return { d, work, answer, exits, kinds: () => events.map((e) => e.kind), cleanup: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 }) }; // Windows keeps the folder of a process that just ended for a moment
}

test('N-14 AC-1, AC-2: a session whose process ignores the hang-up has ended within 10 seconds of its stop, and is shown as ended', { timeout: 60_000 }, async () => {
  let drew = '';
  const f = fixture((o) => {
    const p = nodePtySpawner({ ...o, file: process.execPath, args: ['-e', 'process.on("SIGHUP", () => {}); console.log("READY"); setTimeout(() => {}, 60000)'] });
    p.onData((x) => { drew += x; });
    return p;
  });
  let pid = 0;
  try {
    const s = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'w' });
    pid = s.pid!;
    while (!drew.includes('READY')) await new Promise((r) => setTimeout(r, 50));
    const t0 = Date.now(), said = await f.answer('session.kill', { sessionId: s.id }), ms = Date.now() - t0;
    assert.deepEqual([isAlive(pid), said], [false, { t: 'rpc.result', id: 1, ok: true, result: { ok: true } }]);
    assert.ok(ms < 10_000, `${ms} ms`);
    const { state, pid: shown } = f.d.session(s.id).info;
    assert.deepEqual([state, shown, f.exits().length], ['exited', null, 1]);
    assert.equal((f.exits()[0] as { requested: boolean }).requested, true);
  } finally { if (pid && isAlive(pid)) process.kill(pid, 'SIGKILL'); f.cleanup(); }
});

test('N-14 AC-3: a stop that left the process running is answered as failed, and the session stays as it is; asked again it is tried again, and it is shown as ended once it has (AC-2)', async () => {
  const { all, spawner } = stubs(), f = fixture(spawner);
  try {
    const s = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'w' });
    const both = await Promise.all([f.answer('session.kill', { sessionId: s.id }), f.answer('session.kill', { sessionId: s.id })]);
    const failed = { t: 'rpc.result', id: 1, ok: false, error: `the stop failed: its claude is still running on this computer (process ${s.pid})` };
    assert.deepEqual(both, [failed, failed], 'whoever asked meanwhile hears it too');
    assert.deepEqual([f.d.session(s.id).info.state, f.exits(), f.d.session(s.id).place?.outlived], ['spawning', [], true]);
    assert.deepEqual(all[0].asked, ['SIGHUP', 'SIGKILL']);
    all[0].obeys = true;
    assert.equal((await f.answer('session.kill', { sessionId: s.id })).ok, true);
    assert.deepEqual([f.d.session(s.id).info.state, f.exits()], ['exited', [{ exitCode: 0, requested: true }]]);
  } finally { f.cleanup(); }
});

test('N-14 AC-4: a session whose stop failed is not started on the account it was to move to: it stays on its own, and can move once it has ended', async () => {
  const { all, spawner } = stubs(), f = fixture(spawner);
  try {
    const s = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'w' });
    const said = await f.answer('session.handoff', { sessionId: s.id, toAccountId: 'acc_2' });
    assert.deepEqual(said, { t: 'rpc.result', id: 1, ok: false, error: `handoff failed: the stop failed: its claude is still running on this computer (process ${s.pid})` });
    assert.deepEqual(all.map((p) => p.account), ['acc_1'], 'nothing was started');
    const { accountId, previousAccounts, state } = f.d.session(s.id).info;
    assert.deepEqual([accountId, previousAccounts ?? [], state], ['acc_1', [], 'spawning']);
    assert.ok(!f.kinds().includes('session.handoff'));
    all[0].end();
    assert.deepEqual([f.d.session(s.id).info.state, f.exits()], ['exited', [{ exitCode: 0, requested: true }]], 'nothing takes its place, so its end is shown (AC-2)');
    assert.equal((await f.answer('session.handoff', { sessionId: s.id, toAccountId: 'acc_2' })).ok, true);
    assert.deepEqual(all.map((p) => p.account), ['acc_1', 'acc_2']);
  } finally { f.cleanup(); }
});

test('N-14 AC-3: a check of Fleet\'s own whose stop failed still gives its answer, its conversation is deleted all the same, and the node\'s log says that it runs on', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-stop-')), log: string[] = [];
  t.mock.method(console, 'error', (line: string) => { log.push(line); });
  try {
    const s = { info: { name: 'reader-a' }, stop: async () => { throw new Error('the stop failed'); } };
    const host = { nodeId: () => 'n', dataDir: dir, shuttingDown: () => false, spawn: async () => ({ id: 'r1' }), session: () => s } as unknown as AccountHost;
    const book = new AccountBook(host, 'linux');
    book.load([{ id: 'a', nodeId: 'n', name: 'a', configDir: dir, status: 'ready', usage: null, adopted: false }]);
    let after = 0;
    const hidden = (book as unknown as { hidden: (id: string, what: string, o: object, use: () => Promise<string>, after: () => void) => Promise<string> }).hidden.bind(book);
    assert.equal(await hidden('a', 'reader', {}, async () => 'the answer', () => { after++; }), 'the answer');
    assert.deepEqual([after, log], [1, ['[fleet-node] reader-a: the stop failed']]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
