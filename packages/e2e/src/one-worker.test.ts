// One task, one worker (O-12), whatever becomes of the link: a real hub, task runner and node daemon in one process, the
// link between them through a proxy that a test cuts. The computer, its claude and what it answers about memory are stubs.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Auth, createServer, Db, Hub, loadSecrets, TaskRunner } from '@fleet/hub';
import { Daemon, type DaemonConfig } from '@fleet/node';

const until = async (what: string, cond: () => boolean) => {
  for (const end = Date.now() + 20_000; !cond(); await new Promise((r) => setTimeout(r, 10))) if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
};
const listen = (s: net.Server) => new Promise<number>((r) => { s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)); });

/** A claude that only runs until it is killed. Pids past any real one: a stop looks its pid up on the real computer. */
function claudes() {
  let pid = 2 ** 24;
  const live = new Set<number>();
  const spawner: NonNullable<ConstructorParameters<typeof Daemon>[1]> = () => {
    const me = ++pid;
    const ended: Array<(e: { exitCode: number }) => void> = [];
    let exit: { exitCode: number } | null = null;
    live.add(me);
    return {
      pid: me, get exit() { return exit; }, write() {}, resize() {}, onData: () => () => {}, onExit: (cb) => { ended.push(cb); return () => {}; },
      kill() { if (exit) return; live.delete(me); exit = { exitCode: 0 }; for (const cb of ended) cb(exit); },
    };
  };
  return { spawner, live };
}

type Started = ReturnType<Daemon['spawn']>;
/** The hub, the node and a task, once the link was lost and is back. `onSpawn` makes each start the hub asks for, the first one cutting the link. */
async function rig(t: TestContext, onSpawn: (nth: number, start: () => Started, cut: () => void) => Started) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-one-worker-')));
  const work = path.join(dir, 'work');
  const data = path.join(dir, 'node');
  fs.mkdirSync(work);
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify({ nodeId: 'node_t', accounts: [{ id: 'acc_1', nodeId: 'node_t', name: 'main', configDir: path.join(dir, 'acc'), status: 'ready', usage: null }], sessions: [] }));

  const db = new Db(path.join(dir, 'hub'));
  const hub = new Hub(db, { publicUrl: 'http://hub', allowedPermissionModes: [], rotateResumePrompt: 'continue', humanActiveMs: 200, heartbeatMs: 60_000 });
  const tasks = new TaskRunner(hub, db.tasks, { tickMs: 3_600_000, log: () => {} }); // ticked by hand
  const auth = new Auth(loadSecrets(path.join(dir, 'hub'), { FLEET_NODE_TOKEN: 'node-token' }).secrets);
  const server = createServer({ hub, auth, webDir: path.join(dir, 'hub'), features: [] });
  const hubPort = await listen(server);

  const open = new Set<net.Socket>();
  const proxy = net.createServer((a) => {
    const b = net.connect(hubPort, '127.0.0.1');
    for (const [s, to] of [[a, b], [b, a]]) { open.add(s); s.on('error', () => undefined); s.on('close', () => { open.delete(s); to.destroy(); }); s.pipe(to); }
  });
  const cut = () => { for (const s of open) s.destroy(); };

  const pc = claudes();
  // The system answers no question about memory until the end: a start that waited for one would wait across the cut.
  let answer!: () => void;
  const slow = new Promise<void>((r) => { answer = r; });
  const reader = { processes: async () => new Map<number, never>(), machine: async () => { await slow; return { memBytes: 0, totalBytes: 1, cpuMs: 0, cores: 1 }; }, rest() {} };
  const cfg: DaemonConfig = { name: 'desk', dataDir: data, hubUrl: `ws://127.0.0.1:${await listen(proxy)}`, nodeToken: 'node-token', roots: [work], claudeBin: process.execPath, maxSessions: 8, version: '0', memoryLimit: { mb: 4000, problem: null } };
  const daemon = new Daemon(cfg, pc.spawner, reader);
  daemon.accounts.refresh = async (id) => daemon.accounts.must(id); // no `claude auth status` here
  const spawn = daemon.spawn.bind(daemon);
  let asked = 0;
  daemon.spawn = (p) => onSpawn(++asked, () => spawn(p), cut);
  t.after(async () => {
    answer();
    await daemon.shutdown();
    for (const s of daemon.sessions.values()) s.dispose(); // or its first prompt waits on, 5 minutes long: a node that ends takes its process with it
    tasks.stop();
    hub.closeAll();
    server.closeAllConnections();
    proxy.close();
    cut();
    await new Promise((r) => server.close(r));
    await until('the hub to let go of the node', () => !hub.reported.has('node_t'));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await daemon.start();
  await until('the node to report', () => hub.reported.has('node_t'));
  const { task } = await tasks.create({ objective: 'x', output: 'y', done: { kind: 'owner' }, nodeId: 'node_t', cwd: work }, 'owner');
  await until('the link to be lost', () => asked === 1 && db.tasks.get(task.id)!.startLost === true);
  await until('the node to be back', () => hub.reported.has('node_t'));
  /** The task has one worker, which it keeps. */
  const one = () => {
    assert.equal(pc.live.size, 1, 'claudes that run');
    const workers = [...daemon.sessions.values()].filter((s) => s.info.name === `task-${task.id}`);
    const now = db.tasks.get(task.id)!;
    assert.deepEqual([workers.length, now.status, now.attempts, now.sessionId], [1, 'working', 1, workers[0].id]);
  };
  return { tasks, answer, one, asked: () => asked };
}

test('a link lost while a task\'s worker starts on a computer with a memory limit leaves the task one worker, and it keeps it', { timeout: 60_000 }, async (t) => {
  // Cut once the worker runs and before the hub hears so: a start that waited for the computer's memory would never get there.
  const r = await rig(t, (nth, start, cut) => { const s = start(); if (nth === 1) void s.then(cut, cut); return s; });
  await r.tasks.tick();
  r.answer();
  await r.tasks.tick();
  r.one();
  assert.equal(r.asked(), 1, 'the hub found it and asked for no other');
});

for (const [how, order] of [['the first start\'s look ends first', [[0], [1]]], ['the second start\'s ends first', [[1], [0]]], ['both end at once', [[0, 1]]]] as const) {
  test(`a link lost while its computer still looks a task's folder up leaves the task one worker: ${how}`, { timeout: 60_000 }, async (t) => {
    // The first thing a start does is look its folder up: held here until the test lets it go on.
    const looks: Array<() => void> = [];
    const starts: Started[] = [];
    let starting = false;
    const stat = fs.promises.stat;
    t.mock.method(fs.promises, 'stat', async (...a: Parameters<typeof stat>) => { if (starting) await new Promise<void>((r) => { looks.push(r); }); return stat(...a); });
    const r = await rig(t, (nth, start, cut) => { starting = true; const s = start(); starting = false; starts.push(s); if (nth === 1) cut(); return s; });
    const again = r.tasks.tick();
    await until('the hub to ask again', () => looks.length === 2);
    for (const ends of order) { for (const n of ends) looks[n](); await Promise.all(ends.map((n) => starts[n])); }
    await again;
    await r.tasks.tick();
    r.one();
    assert.equal(r.asked(), 2);
  });
}
