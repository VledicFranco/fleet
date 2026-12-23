// N-14: what the node answers and shows once a stop is over, through the real Daemon. A process that nothing ends is a stub, since
// no system has one to order; the one that ignores the hang-up is real, in a real terminal, on Windows too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEYS, type AccountInfo, type NodeToHub } from '@fleet/protocol';
import { isAlive, nodePtySpawner, type PtyExit, type PtyOptions, type PtyProcess } from '@fleet/terminal';
import type { ManagedSession } from '../session/index.ts';
import { sleep } from '../util.ts';
import { AccountBook, type AccountHost } from './account-book.ts';
import { Daemon } from './daemon.ts';
import { dispatchRpc, rpcAnswer } from './rpc.ts';

interface Stub extends PtyProcess { account: string; asked: string[]; written: string[]; obeys: boolean; draw(screen: string): void; end(): void }

/** Claude Code's prompt box. */
const BOX = `${'─'.repeat(60)}\r\n❯ \r\n${'─'.repeat(60)}`;
const until = async (what: () => boolean, ms = 10_000) => { for (const t = Date.now(); !what() && Date.now() - t < ms;) await sleep(20); };

/** A process that ends only where it `obeys`. Pids past any real one: a stop looks its pid up on the real computer. */
function stubs() {
  const all: Stub[] = [];
  const spawner = (o: PtyOptions): PtyProcess => {
    const exits = new Set<(e: PtyExit) => void>();
    let exit: PtyExit | null = null, print = (_: string) => {};
    const p: Stub = {
      account: path.basename(o.env.CLAUDE_CONFIG_DIR ?? ''), asked: [], written: [], obeys: false, pid: 2 ** 24 + all.length, get exit() { return exit; }, write(d) { p.written.push(d); }, draw(screen) { print(screen); }, resize() {},
      kill(s = '') { p.asked.push(s); if (p.obeys) p.end(); },
      onData: (f) => { print = f; return () => {}; }, onExit: (cb) => { exits.add(cb); return () => { exits.delete(cb); }; },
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
  const events: Array<{ session?: string | null; kind: string; data: unknown }> = [];
  (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => { if (m.t === 'event') events.push({ session: m.event.sessionId, kind: m.event.kind, data: m.event.data }); };
  /** What the hub is sent for a call of its own. */
  const answer = (method: 'session.kill' | 'session.handoff', params: object) => rpcAnswer(1, () => dispatchRpc(d, method, params as never), () => {}, () => {});
  const said = (kind: string) => events.filter((e) => e.kind === kind).map((e) => e.data), exits = () => said('session.exited');
  return { d, work, answer, said, exits, of: (id: string) => events.filter((e) => e.session === id), kinds: () => events.map((e) => e.kind), cleanup: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 }) }; // Windows keeps the folder of a process that just ended for a moment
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

// As where there are signals. On Windows its console is closed by then, and its terminal passes nothing on (pty.ts).
test('N-14 AC-4: a handoff whose stop failed leaves a session whose terminal still takes keys open to prompts: nothing is typed meanwhile, then its first prompt goes in there, and the next one', async () => {
  const { all, spawner } = stubs(), f = fixture(spawner);
  try {
    const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'w', prompt: 'build it' });
    const s = f.d.session(id), claude = all[0];
    s.handleHook({ hook_event_name: 'SessionStart' });
    claude.draw(BOX);
    assert.equal((await f.answer('session.handoff', { sessionId: id, toAccountId: 'acc_2' })).ok, false);
    assert.deepEqual([claude.written, s.handingOff, s.info.accountId, all.length], [[], false, 'acc_1', 1]);
    /** Typed there, whole and once, with its Enter; then taken. */
    const goesIn = async (text: string, from: number) => {
      await until(() => claude.written.length >= from + 2);
      assert.deepEqual([claude.written.length, claude.written[from]?.includes(text), claude.written[from + 1]], [from + 2, true, KEYS.enter], text);
      s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: text });
    };
    await goesIn('build it', 0);
    await until(() => f.kinds().includes('session.initial-prompt'));
    assert.deepEqual(f.said('session.initial-prompt'), [{ accepted: true }]);
    s.handleHook({ hook_event_name: 'Stop' });
    const next = s.submit('and then this');
    await goesIn('and then this', 2);
    assert.deepEqual(await next, { accepted: true });
  } finally { all[0]?.end(); f.cleanup(); }
});

test('a stop that comes once the claude a handoff or a restart of the node takes away has ended, before another is started, ends the session: nothing is started, and its end is told once', async () => {
  const { all, spawner } = stubs(), f = fixture(spawner);
  try {
    /** A worker with a first prompt whose claude a handoff ends, and what `then` does in that very moment, as what that one started is still being ended. */
    const leaving = async <T,>(name: string, then: (id: string) => T) => {
      const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name, prompt: 'build it' }), s = f.d.session(id), claude = all.at(-1)!;
      const moved = f.answer('session.handoff', { sessionId: id, toAccountId: 'acc_2' });
      s.handleHook({ hook_event_name: 'SessionStart' });
      claude.draw(BOX);
      await until(() => claude.asked.length > 0);
      claude.end();
      assert.deepEqual([s.pty, s.info.state], [null, 'idle'], 'nothing is said of it: the next one takes its place');
      const started = all.length, exits = f.exits().length;
      return { id, s, started, exits, said: await Promise.all([then(id), moved]) };
    };
    const ended = { exitCode: 0, requested: true };
    const givenUp = async (id: string) => {
      const said = () => f.of(id).filter((e) => e.kind.startsWith('session.initial-prompt')).map((e) => e.kind);
      await until(() => said().length > 0);
      assert.deepEqual(said(), ['session.initial-prompt.skipped']);
    };
    const w = await leaving('stopped', (sessionId) => f.answer('session.kill', { sessionId }));
    assert.deepEqual(w.said.map((x) => (x.t === 'rpc.result' && !x.ok ? x.error : 'ok')), ['ok', 'the session was stopped during the handoff']);
    assert.deepEqual([all.length, w.s.info.state, w.s.info.pid, w.s.info.accountId, f.exits().slice(w.exits)], [w.started, 'exited', null, 'acc_1', [ended]]);
    await w.s.stop();
    assert.equal(f.exits().length, w.exits + 1, 'told once');
    await givenUp(w.id);
    assert.equal((await f.answer('session.handoff', { sessionId: w.id, toAccountId: 'acc_2' })).ok, true, 'and it can be started again');
    assert.deepEqual([all.length, all.at(-1)!.account, w.s.info.state], [w.started + 1, 'acc_2', 'spawning']);

    // The start on the other account failed, which ended the session: a stop after that has no other end to tell.
    const lost = await leaving('lost', () => { fs.rmSync(f.work, { recursive: true }); });
    assert.equal(lost.said[1].ok, false);
    await givenUp(lost.id);
    await lost.s.stop();
    assert.deepEqual([lost.s.info.state, f.exits().length, f.said('session.start.failed').length], ['exited', lost.exits, 1]);
    fs.mkdirSync(f.work);

    // A restart of the node takes it away: the next start does not bring it back.
    const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'restarted' }), s = f.d.session(id), before = f.exits().length;
    const stopped = s.stop({ replacing: true });
    await until(() => all.at(-1)!.asked.length > 0);
    all.at(-1)!.end();
    await Promise.all([s.stop(), stopped]);
    assert.deepEqual([s.info.state, s.killRequested, f.exits().slice(before)], ['exited', true, [ended]]);
  } finally { for (const p of all) p.end(); f.cleanup(); }
});

test('the first prompt of a worker that is stopped, or whose claude ends, before it went in is given up, and said to be: what is started there later is typed nothing, as where its task was canceled', async () => {
  const { all, spawner } = stubs(), f = fixture(spawner);
  type W = { s: ManagedSession; claude: Stub };
  const idle = (w: W) => { w.s.handleHook({ hook_event_name: 'SessionStart' }); };
  /** What happens to a worker that was given «build it», what its claude was typed by then, and whether that prompt was still not typed: the timeline says that it was not sent, and which. */
  const ways: Array<[string, (w: W) => unknown, RegExp | null, boolean]> = [
    ['stopped before it was idle', (w) => { w.claude.obeys = true; return w.s.stop(); }, null, true],
    ['ended by itself before it was idle', (w) => { w.claude.end(); }, null, true],
    ['ended between idle and the paste', async (w) => { idle(w); await sleep(0); w.claude.end(); }, null, true],
    ['ended as it waited for its turn', async (w) => {
      idle(w);
      void w.s.submit('and then this').catch(() => undefined);
      await until(() => w.claude.written.length === 2);
      await sleep(200);
      w.claude.end();
    }, /and then this/, true],
    ['ended between the paste and its Enter', async (w) => { idle(w); await until(() => w.claude.written.length === 1); w.claude.end(); }, /build it/, false],
    ['a stop that failed', (w) => assert.rejects(w.s.stop(), /the stop failed/), null, true],
  ];
  try {
    const done = await Promise.allSettled(ways.map(async ([way, happens, typed, given]) => {
      const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: way, prompt: 'build it' }), s = f.d.session(id), claude = all.find((p) => p.pid === s.pty!.pid)!;
      await happens({ s, claude });
      if (claude.exit) await f.d.handoff({ sessionId: id, toAccountId: 'acc_2' });
      const now = all.find((p) => p.pid === s.pty!.pid)!, before = now === claude ? claude.written.length : 0;
      assert.equal(now === claude, way === 'a stop that failed', way);
      idle({ s, claude: now });
      now.draw(BOX);
      await sleep(900);
      assert.deepEqual(now.written.slice(before), [], `${way}: nothing is typed there`);
      assert.deepEqual([claude.written.filter((x) => x !== KEYS.enter).length, typed?.test(claude.written[0]) ?? true], [typed ? 1 : 0, true], way);
      const said = () => f.of(id).filter((e) => e.kind.startsWith('session.initial-prompt')).map((e) => [e.kind, e.data]);
      await until(() => said().length > 0);
      assert.deepEqual(said(), [['session.initial-prompt.skipped', { reason: `its session was stopped, or ended, before ${given ? 'it went in' : 'anything said that it was taken'}` }]], way);
    }));
    assert.deepEqual(done.flatMap((d) => (d.status === 'rejected' ? [String((d.reason as Error).message)] : [])), []);
  } finally { for (const p of all) p.end(); f.cleanup(); }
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
