// A handoff and its folder's trust question (A-23, ADR-029), through the real Daemon with a stub PTY that draws what the test says
// and writes down every key typed into it: trust is kept per account, so the new account asks again, and the node answers yes
// there only for a session it saw get past that question on the account it left (at its prompt). One still starting, at an
// earlier gate, at the question, or stopped or exited before its prompt, waits for the owner; so does one that this run of the
// node has not seen past it. One that only its start hook calls idle is not handed off before its screen was read. The last test is of
// another start through the Daemon: a worker the supervisor gives its first prompt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEYS, type NodeToHub } from '@fleet/protocol';
import type { PtyExit, PtyOptions, PtyProcess } from '@fleet/terminal';
import type { ResourceReader } from '../resources/index.ts';
import { sleep } from '../util.ts';
import { Daemon } from './daemon.ts';

/** One claude: what it was given, what was typed into it, and a screen the test draws. */
interface Claude { opts: PtyOptions; written: string[]; draw(screen: string): void; end(): void }

const rule = '─'.repeat(60);
const BOX = `${rule}\r\n❯ \r\n${rule}\r\n  ? for shortcuts`;
const TRUST = ' Quick safety check: Is this a project you created or one you trust?\r\n\r\n ❯ No, exit\r\n   Yes, I trust this folder\r\n\r\n enter to confirm · esc to cancel';
/** Claude Code's login screen (packages/claude/src/classify.test.ts LOGIN), which comes before the trust question. */
const LOGIN = ' Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.\r\n Select login method:\r\n ❯ 1. Claude account with subscription · Individual, Team, or Enterprise\r\n   2. Anthropic Console account · API usage billing';
const until = async (what: () => boolean, ms = 3000) => { for (const t = Date.now(); !what() && Date.now() - t < ms;) await sleep(20); };
/** A computer with no process to read: a started daemon reads none of the real one's. */
const reader: ResourceReader = { processes: async () => new Map(), machine: async () => ({ memBytes: 0, totalBytes: 1, cpuMs: 0, cores: 1 }), rest() {} };

function fixture(t: { after(f: () => void | Promise<void>): void }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-handoff-')));
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const claudes: Claude[] = [];
  // Pids past any real one: a stop looks its pid up on the real computer.
  let pid = 2 ** 26;
  const spawner = (opts: PtyOptions): PtyProcess => {
    const exits: Array<(e: PtyExit) => void> = [];
    let exit: PtyExit | null = null, print = (_: string) => {};
    const c: Claude = { opts, written: [], draw: (screen) => print(`\x1b[2J\x1b[H${screen}`), end: () => { if (exit) return; exit = { exitCode: 0 }; for (const cb of exits) cb(exit); } };
    claudes.push(c);
    return {
      pid: ++pid, get exit() { return exit; }, resize() {}, kill: () => c.end(),
      write: (d: string) => { c.written.push(d); },
      onData: (f) => { print = f; return () => {}; }, onExit: (cb) => { exits.push(cb); return () => {}; },
    };
  };
  const accounts = [
    { id: 'acc_1', nodeId: 'node_t', name: 'main', configDir: path.join(dir, 'acc'), status: 'ready' as const, usage: null, adopted: false },
    { id: 'acc_2', nodeId: 'node_t', name: 'second', configDir: path.join(dir, 'acc2'), status: 'ready' as const, usage: null, adopted: false },
  ];
  const events: Array<{ kind: string; data: Record<string, unknown> }> = [];
  const daemons: Daemon[] = [];
  const started = new Set<Daemon>();
  /** A node on this data dir, its two accounts loaded, telling its events here. Its claude is the stub PTY; a start asks Node for its version. */
  const daemon = () => {
    const d = new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [work], claudeBin: process.execPath, maxSessions: 8, version: '0' }, spawner, reader);
    d.nodeId = 'node_t';
    d.accounts.load(accounts);
    d.accounts.refresh = async (id) => d.accounts.must(id); // no `claude auth status` here
    (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => { if (m.t === 'event') events.push({ kind: m.event.kind, data: m.event.data as Record<string, unknown> }); };
    daemons.push(d);
    return d;
  };
  const d = daemon();
  /** Starts it as a node does: it reads state.json and resumes what it saved; it is stopped when the test ends. */
  const start = async (x: Daemon) => { started.add(x); await x.start(); x.nodeId = 'node_t'; x.accounts.load(accounts); };
  t.after(async () => {
    for (const x of daemons) { if (started.has(x)) await x.shutdown(); for (const s of x.sessions.values()) s.dispose(); }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  /** A worker on the first account, its claude drawing `screen` until the node has read it. */
  const worker = async (name: string, screen: string, state: string) => {
    const info = await d.spawn({ accountId: 'acc_1', cwd: work, role: 'worker', name });
    claudes.at(-1)!.draw(screen);
    await until(() => d.session(info.id).info.state === state);
    assert.equal(d.session(info.id).info.state, state, `${name} reads its screen`);
    return d.session(info.id);
  };
  /** Hands it to the second account, whose claude asks whether to trust the folder: that claude. */
  const handedAsked = async (id: string, on = d) => {
    await on.handoff({ sessionId: id, toAccountId: 'acc_2' });
    const next = claudes.at(-1)!;
    assert.equal(next.opts.env.CLAUDE_CONFIG_DIR, on.accounts.must('acc_2').configDir, 'started on the second account');
    next.draw(TRUST);
    await until(() => on.session(id).info.gate === 'trust');
    assert.equal(on.session(id).info.gate, 'trust');
    return next;
  };
  /** What is typed into it while the node has looked at the question for 1.5 s: more than one look, and the next after a yes was typed. */
  const typedIn = async (c: Claude) => { await sleep(1500); return c.written; };
  const autoTrusted = () => events.filter((e) => e.kind === 'session.trust.auto').map((e) => e.data);
  return { d, daemon, start, claudes, work, worker, handedAsked, typedIn, autoTrusted };
}

test('A-23 AC-4: a handoff answers the new account\'s trust question for a session seen past it on the account it left, and only for one', async (t) => {
  const f = fixture(t);
  const trusted = await f.worker('trusted', BOX, 'idle');
  assert.equal(trusted.trust.past, true, 'at its prompt: past the question on this account');
  const next = await f.handedAsked(trusted.id);
  assert.equal(trusted.trust.past, false, 'on the new account it has not got past it yet');
  await until(() => next.written.length > 0);
  assert.deepEqual(next.written, [KEYS.down], 'Down to «Yes, I trust this folder», as before');
  next.draw(TRUST.replace(' ❯ No, exit\r\n   Yes', '   No, exit\r\n ❯ Yes'));
  await until(() => next.written.includes(KEYS.enter));
  assert.deepEqual(next.written, [KEYS.down, KEYS.enter], 'then Enter, once it is marked');
  assert.deepEqual(f.autoTrusted(), [{ reason: 'folder already trusted by the owner on the previous account' }]);
  next.draw(BOX);
  await until(() => trusted.info.state === 'idle');
  assert.equal(trusted.trust.past, true, 'at its prompt on the new account: past it there too');
});

test('A-23 AC-4: handed to an account that already trusts the folder, which asks nothing, a session keeps no yes: the next folder it asks about, as after a /cd, waits for the owner with nothing typed', async (t) => {
  const f = fixture(t);
  const s = await f.worker('moved', BOX, 'idle');
  await f.d.handoff({ sessionId: s.id, toAccountId: 'acc_2' });
  const next = f.claudes.at(-1)!;
  assert.equal(s.trust.given, true, 'carried, for the question this start may ask');
  next.draw(BOX);
  await until(() => s.info.state === 'idle');
  assert.deepEqual([s.info.state, s.trust.given, s.trust.past], ['idle', false, true]);
  next.draw(TRUST);
  await until(() => s.info.gate === 'trust');
  assert.deepEqual(await f.typedIn(next), [], 'no key: the yes is the owner\'s');
  assert.deepEqual([s.info.state, s.info.gate], ['gate', 'trust']);
  assert.deepEqual(f.autoTrusted(), []);
});

test('A-23 AC-4: a session handed off while it asks whether to trust its folder carries no trust: the new account asks the owner, and nothing is typed', async (t) => {
  const f = fixture(t);
  const asks = await f.worker('asks', TRUST, 'gate');
  assert.deepEqual([asks.info.gate, asks.trust.past], ['trust', false]);
  const next = await f.handedAsked(asks.id);
  assert.deepEqual(await f.typedIn(next), [], 'no key: the yes is the owner\'s');
  assert.deepEqual([asks.info.accountId, asks.info.state, asks.trust.given, asks.trust.past], ['acc_2', 'gate', false, false]);
  assert.deepEqual(f.autoTrusted(), []);
  // The owner says yes in Fleet: only then is it pressed, and on their word.
  asks.trustFolder();
  await until(() => next.written.length > 0);
  assert.deepEqual(next.written, [KEYS.down]);
});

test('A-23 AC-4: one stopped at that question carries no trust either, though the last screen it drew before it ended was not the question', async (t) => {
  const f = fixture(t);
  const stopped = await f.worker('stopped', TRUST, 'gate');
  // As it ends, its screen is wiped: the classifier sees no gate any more, and the session is starting again as far as it can tell.
  f.claudes.at(-1)!.draw('');
  await until(() => stopped.info.gate !== 'trust');
  assert.deepEqual([stopped.info.state, stopped.info.gate ?? null], ['spawning', null]);
  f.claudes.at(-1)!.end();
  await until(() => stopped.info.state === 'exited');
  assert.deepEqual([stopped.info.state, stopped.trust.past], ['exited', false], 'it never reached its prompt, whatever its last screen showed');
  assert.deepEqual(await f.typedIn(await f.handedAsked(stopped.id)), [], 'no key: the yes is the owner\'s');
  assert.deepEqual([stopped.info.accountId, stopped.trust.given], ['acc_2', false]);
  assert.deepEqual(f.autoTrusted(), []);
});

test('A-23 AC-4: one handed off before it reached the question carries no trust: still starting with nothing drawn, at the login screen, or stopped while starting', async (t) => {
  const f = fixture(t);
  // Still starting: claude takes a second or more to draw the question, and her handoff can come first.
  const starting = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'starting' });
  assert.deepEqual([f.d.session(starting.id).info.state, f.d.session(starting.id).trust.past], ['spawning', false]);
  const first = await f.handedAsked(starting.id);
  // At the login screen, which comes before the question.
  const login = await f.worker('login', LOGIN, 'gate');
  assert.deepEqual([login.info.gate, login.trust.past], ['login', false]);
  const second = await f.handedAsked(login.id);
  // Stopped while starting (fleet_kill, then fleet_handoff): it exited before anything was drawn.
  const killed = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'killed' });
  await f.d.session(killed.id).stop();
  await until(() => f.d.session(killed.id).info.state === 'exited');
  assert.deepEqual([f.d.session(killed.id).info.state, f.d.session(killed.id).trust.past], ['exited', false]);
  const third = await f.handedAsked(killed.id);
  for (const [name, c] of [['starting', first], ['login', second], ['killed', third]] as const) assert.deepEqual(await f.typedIn(c), [], `${name}: no key, the yes is the owner's`);
  assert.deepEqual([starting.id, login.id, killed.id].map((id) => [f.d.session(id).info.accountId, f.d.session(id).trust.given]), [['acc_2', false], ['acc_2', false], ['acc_2', false]]);
  assert.deepEqual(f.autoTrusted(), [], 'and no session.trust.auto');
});

test('A-23 AC-4: a yes that was not needed is over as the session takes a prompt, also where its prompt box is drawn as Fleet does not know it; and a second handoff, from the question itself, carries none', async (t) => {
  const f = fixture(t);
  const s = await f.worker('new box', BOX, 'idle');
  await f.d.handoff({ sessionId: s.id, toAccountId: 'acc_2' });
  assert.equal(s.trust.given, true);
  f.claudes.at(-1)!.draw('a new Claude Code');
  s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'go on' });
  assert.deepEqual([s.trust.given, s.trust.past], [false, true]);
  // It asks about a folder now, and is handed back before anyone answered.
  f.claudes.at(-1)!.draw(TRUST);
  await until(() => s.info.gate === 'trust');
  await f.d.handoff({ sessionId: s.id, toAccountId: 'acc_1' });
  const back = f.claudes.at(-1)!;
  assert.equal(s.trust.given, false, 'though this start was past its own question once');
  back.draw(TRUST);
  assert.deepEqual(await f.typedIn(back), []);
  assert.deepEqual(f.autoTrusted(), []);
});

test('A-23 AC-4: a session its start hook calls idle before the node read its screen is handed off once that shows its prompt box, trust with it, or the question, without; stopped or ended meanwhile, it is not', async (t) => {
  const f = fixture(t);
  /** Idle by its hook alone, as after a node's restart, and handed off in that moment: nothing of its screen was read yet. */
  const handedAtOnce = async (name: string) => {
    const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name });
    const s = f.d.session(id), first = f.claudes.at(-1)!, started = f.claudes.length;
    s.handleHook({ hook_event_name: 'SessionStart', source: 'resume' });
    assert.deepEqual([s.info.state, s.trust.past, s.lastClass], ['idle', false, null], name);
    const moved = f.d.handoff({ sessionId: id, toAccountId: 'acc_2' });
    await sleep(50);
    assert.deepEqual([f.claudes.length, s.pty !== null, s.handingOff], [started, true, true], `${name}: it runs on while nothing is known, and no node update comes between`);
    return { s, first, moved, started };
  };
  /** Its screen is read, and in that very step the handoff goes on to stop it: it waits for nothing more. */
  const shows = async ({ s, first, moved }: Awaited<ReturnType<typeof handedAtOnce>>, screen: string, read: () => boolean) => {
    first.draw(screen);
    assert.equal(await s.waitFor(read, 60_000), true);
    assert.equal((s as unknown as { stopping: boolean }).stopping, true);
    await moved;
  };
  const box = await handedAtOnce('box');
  await shows(box, BOX, () => box.s.trust.past);
  assert.deepEqual([box.s.info.accountId, box.s.trust.given], ['acc_2', true], 'seen at its prompt box: past the question on the account it left');
  const next = f.claudes.at(-1)!;
  next.draw(TRUST);
  await until(() => next.written.length > 0);
  assert.deepEqual(next.written, [KEYS.down], 'Fleet answers for the owner, who trusts it');
  const asks = await handedAtOnce('asks');
  await shows(asks, TRUST, () => asks.s.info.gate === 'trust');
  assert.deepEqual([asks.s.info.accountId, asks.s.trust.given, asks.first.written], ['acc_2', false, []], 'the question stood there: the yes is the owner\'s');
  for (const [name, over] of [['killed', (h) => h.s.stop()], ['ended by itself', async (h) => h.first.end()]] as Array<[string, (h: Awaited<ReturnType<typeof handedAtOnce>>) => Promise<void>]>) {
    const h = await handedAtOnce(name);
    await Promise.all([assert.rejects(h.moved, /^Error: the session was stopped during the handoff$/), over(h)]);
    assert.deepEqual([h.s.info.state, h.s.info.accountId, f.claudes.length], ['exited', 'acc_1', h.started], `${name}: not brought back`);
  }
  const down = await handedAtOnce('down');
  await Promise.all([assert.rejects(down.moved, /^Error: node is shutting down$/), f.d.shutdown()]);
  assert.deepEqual([down.s.info.accountId, f.claudes.length], ['acc_1', down.started]);
});

test('A-23 AC-4: the first prompt of a worker that is handed off as it starts waits for the new account, whose prompt box takes it', async (t) => {
  const f = fixture(t);
  for (const by of ['supervisor', undefined] as const) {
    const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: by ?? 'owner', prompt: 'build it', by });
    const s = f.d.session(id), first = f.claudes.at(-1)!, end = first.end;
    first.end = () => {}; // told to stop, it runs on for a moment, as Claude Code does
    const moved = f.d.handoff({ sessionId: id, toAccountId: 'acc_2' });
    s.handleHook({ hook_event_name: 'SessionStart' });
    first.draw(BOX);
    await until(() => s.trust.past);
    await sleep(600);
    end();
    await moved;
    const next = f.claudes.at(-1)!;
    next.draw(BOX);
    await until(() => next.written.length > 0);
    assert.deepEqual([first.written, next.written.length > 0 && /build it/.test(next.written[0])], [[], true], by ?? 'the owner');
    s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'build it' }); // taken: else its wait for this hook outlives the test
  }
});

test('A-23 AC-4: after a restart of the node a session carries trust once it is seen at its prompt again, and one that has not drawn it yet asks the owner', async (t) => {
  const f = fixture(t);
  await f.start(f.d);
  const [seen, unseen] = [await f.worker('seen', BOX, 'idle'), await f.worker('unseen', BOX, 'idle')];
  await f.d.shutdown();
  const again = f.daemon(), started = f.claudes.length;
  await f.start(again);
  const both = [seen.id, unseen.id].map((id) => again.session(id)), theirs = f.claudes.slice(started);
  assert.deepEqual(both.map((s) => [s.info.state, s.trust.past]), [['spawning', false], ['spawning', false]]);
  theirs.find((c) => c.opts.args.includes(seen.id))!.draw(BOX);
  await until(() => both[0].trust.past);
  const carried = await f.handedAsked(seen.id, again);
  await until(() => carried.written.length > 0);
  assert.deepEqual(carried.written, [KEYS.down]);
  assert.deepEqual(await f.typedIn(await f.handedAsked(unseen.id, again)), [], 'nobody saw it past the question here: the yes is the owner\'s');
});

test('A-23 AC-1: the first prompt of a worker the supervisor starts waits for its prompt box though the session says it is idle; the owner\'s goes in as before', async (t) => {
  const f = fixture(t);
  for (const by of ['supervisor', undefined] as const) {
    const s = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: by ?? 'owner', prompt: 'build it', by });
    const c = f.claudes.at(-1)!;
    f.d.session(s.id).handleHook({ hook_event_name: 'SessionStart' });
    c.draw('a screen Fleet does not know');
    assert.equal(f.d.session(s.id).info.state, 'idle');
    await sleep(900);
    assert.equal(c.written.length > 0, by === undefined, `${by ?? 'the owner'}: ${JSON.stringify(c.written)}`);
    c.draw(BOX);
    await until(() => c.written.length > 0);
    assert.match(c.written[0], /build it/);
    f.d.session(s.id).handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'build it' }); // taken: else its wait for this hook outlives the test
  }
});
