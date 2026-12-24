// A handoff and its folder's trust question (A-23, ADR-029), through the real Daemon with a stub PTY that draws what the test says
// and writes down every key typed into it: trust is kept per account, so the new account asks again, and the node answers yes
// there only for a session it saw get past that question on the account it left (at its prompt). One still starting, at an
// earlier gate, at the question, or stopped or exited before its prompt, waits for the owner; so does one that this run of the
// node has not seen past it. One that only its start hook calls idle is not handed off before its screen was read. Then what becomes of a
// prompt meanwhile: refused, or not said to be in, and a worker's first one typed on the new account. The last test is of another start
// through the Daemon: a worker the supervisor gives its first prompt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEYS, type NodeToHub } from '@fleet/protocol';
import type { PtyExit, PtyOptions, PtyProcess } from '@fleet/terminal';
import type { ResourceReader } from '../resources/index.ts';
import type { ManagedSession } from '../session/index.ts';
import { sleep } from '../util.ts';
import { Daemon } from './daemon.ts';
import { dispatchRpc } from './rpc.ts';

/** One claude: what it was given, what was typed into it, and a screen the test draws. */
interface Claude { opts: PtyOptions; written: string[]; draw(screen: string): void; end(): void }

const rule = '─'.repeat(60);
const BOX = `${rule}\r\n❯ \r\n${rule}\r\n  ? for shortcuts`;
const TRUST = ' Quick safety check: Is this a project you created or one you trust?\r\n\r\n ❯ No, exit\r\n   Yes, I trust this folder\r\n\r\n enter to confirm · esc to cancel';
/** Claude Code's login screen (packages/claude/src/classify.test.ts LOGIN), which comes before the trust question. */
const LOGIN = ' Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.\r\n Select login method:\r\n ❯ 1. Claude account with subscription · Individual, Team, or Enterprise\r\n   2. Anthropic Console account · API usage billing';
/** `ms` long, counted in looks of 20 ms: a busy computer looks later and waits longer. */
const until = async (what: () => boolean, ms = 3000) => { for (let n = 0; n < ms / 20 && !what(); n++) await sleep(20); };
/** How long ago it was asked, counted in the same looks. */
const since = () => { let looks = 0; const t = setInterval(() => { looks++; }, 20).unref(); return () => { clearInterval(t); return looks * 20; }; };
/** A computer with no process to read: a started daemon reads none of the real one's. */
const reader: ResourceReader = { processes: async () => new Map(), machine: async () => ({ memBytes: 0, totalBytes: 1, cpuMs: 0, cores: 1 }), rest() {} };

type Handed = Awaited<ReturnType<ReturnType<typeof fixture>['handedAtOnce']>>;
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
  const events: Array<{ session?: string | null; kind: string; data: Record<string, unknown> }> = [];
  const daemons: Daemon[] = [];
  const started = new Set<Daemon>();
  /** A node on this data dir, its two accounts loaded, telling its events here. Its claude is the stub PTY; a start asks Node for its version. */
  const daemon = () => {
    const d = new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [work], claudeBin: process.execPath, maxSessions: 8, version: '0' }, spawner, reader);
    d.nodeId = 'node_t';
    d.accounts.load(accounts);
    d.accounts.refresh = async (id) => d.accounts.must(id); // no `claude auth status` here
    (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => { if (m.t === 'event') events.push({ session: m.event.sessionId, kind: m.event.kind, data: m.event.data as Record<string, unknown> }); };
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
  /** Idle by its hook alone, as after a node's restart, and handed off in that moment: nothing of its screen was read yet. `before`: what happens just before. */
  const handedAtOnce = async (name: string, before = async (_: ManagedSession, _on: Claude) => {}, prompt?: string) => {
    const { id } = await d.spawn({ accountId: 'acc_1', cwd: work, role: 'worker', name, prompt });
    const s = d.session(id), first = claudes.at(-1)!, started = claudes.length;
    s.handleHook({ hook_event_name: 'SessionStart', source: 'resume' });
    await before(s, first);
    assert.deepEqual([s.info.state, s.trust.past, s.lastClass?.box ?? false], ['idle', false, false], name);
    const at = Date.now(), waited = since(), moved = d.handoff({ sessionId: id, toAccountId: 'acc_2' });
    moved.catch(() => undefined); // awaited later, by each test
    await sleep(50);
    assert.deepEqual([claudes.length, s.pty !== null, s.handingOff], [started, true, true], `${name}: it runs on while nothing is known, and no node update comes between`);
    return { s, first, moved, started, at, waited };
  };
  /** What is typed into it while the node has looked at the question for 1.5 s: more than one look, and the next after a yes was typed. */
  const typedIn = async (c: Claude) => { await sleep(1500); return c.written; };
  const autoTrusted = () => events.filter((e) => e.kind === 'session.trust.auto').map((e) => e.data);
  return { d, daemon, start, claudes, work, events, worker, handedAsked, handedAtOnce, typedIn, autoTrusted };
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
  // The owner says yes in Fleet: only then is it pressed, and on their word. Pressed twice it is one yes, and the hub is told so: it writes down one (F32).
  const press = () => dispatchRpc(f.d, 'session.trust', { sessionId: asks.id }), twice = await Promise.allSettled([press(), press()]);
  assert.deepEqual(twice.map((r) => (r.status === 'fulfilled' ? r.value : (r.reason as Error).message.slice(0, 29))), [{ ok: true }, 'It was given that yes already']);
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
  /** Its screen is read, and before anything else can happen the handoff goes on to stop it: it waits for nothing more. */
  const shows = async ({ s, first, moved }: Handed, screen: string, read: () => boolean) => {
    first.draw(screen);
    assert.equal(await s.waitFor(read, 60_000), true);
    await new Promise<void>((r) => process.nextTick(r)); // all that was only waiting for its turn in this step
    assert.ok((s as unknown as { stopping: boolean }).stopping || s.info.accountId === 'acc_2', 'being stopped, or, as on Windows, moved already');
    await moved;
  };
  const box = await f.handedAtOnce('box');
  await shows(box, BOX, () => box.s.trust.past);
  assert.deepEqual([box.s.info.accountId, box.s.trust.given], ['acc_2', true], 'seen at its prompt box: past the question on the account it left');
  const next = f.claudes.at(-1)!;
  next.draw(TRUST);
  await until(() => next.written.length > 0);
  assert.deepEqual(next.written, [KEYS.down], 'Fleet answers for the owner, who trusts it');
  const asks = await f.handedAtOnce('asks');
  await shows(asks, TRUST, () => asks.s.info.gate === 'trust');
  assert.deepEqual([asks.s.info.accountId, asks.s.trust.given, asks.first.written], ['acc_2', false, []], 'the question stood there: the yes is the owner\'s');
  for (const [name, over] of [['killed', (h) => h.s.stop()], ['ended by itself', async (h) => h.first.end()]] as Array<[string, (h: Handed) => Promise<void>]>) {
    const h = await f.handedAtOnce(name);
    await Promise.all([assert.rejects(h.moved, /^Error: the session was stopped during the handoff$/), over(h)]);
    assert.deepEqual([h.s.info.state, h.s.info.accountId, f.claudes.length], ['exited', 'acc_1', h.started], `${name}: not brought back`);
    assert.ok(h.waited() < 3000, `${name}: said at once, not once the wait for its screen ran out`);
  }
  const down = await f.handedAtOnce('down');
  await Promise.all([assert.rejects(down.moved, /^Error: node is shutting down$/), f.d.shutdown()]);
  assert.deepEqual([down.s.info.accountId, f.claudes.length], ['acc_1', down.started]);
  assert.ok(down.waited() < 3000, 'a node that stops does not wait for the screen');
});

test('A-23 AC-4: a session idle by its start hook whose screen never shows anything is handed off after 5 s, and carries no trust: the new account asks the owner, and nothing is typed', async (t) => {
  const f = fixture(t);
  const h = await f.handedAtOnce('blank');
  await h.moved;
  const took = Date.now() - h.at, waited = h.waited();
  assert.ok(took > 4900 && waited < 8000, `handed off after ${took} ms, ${waited} of them in looks`);
  assert.deepEqual([h.s.info.accountId, h.s.trust.given], ['acc_2', false], 'idle is no sign that it got past the question');
  f.claudes.at(-1)!.draw(TRUST);
  await until(() => h.s.info.gate === 'trust');
  assert.deepEqual(await f.typedIn(f.claudes.at(-1)!), [], 'no key: the yes is the owner\'s');
  assert.deepEqual([h.s.info.state, f.autoTrusted()], ['gate', []]);
});

test('A-23 AC-4: an account that is gone, or needs a login, refuses the handoff, at once or by the time the screen is read, and the session runs on where it is, its first prompt typed there', async (t) => {
  const f = fixture(t);
  const login = await f.handedAtOnce('login', undefined, 'build it');
  f.d.accounts.must('acc_2').status = 'needs-login';
  login.first.draw(BOX);
  await assert.rejects(login.moved, /^Error: account second needs login$/);
  await until(() => login.first.written.includes(KEYS.enter));
  assert.match(login.first.written[0], /build it/);
  login.s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'build it' });
  await until(() => f.events.some((e) => e.kind === 'session.initial-prompt'));
  assert.deepEqual(f.events.filter((e) => e.kind.startsWith('session.initial-prompt')).map((e) => e.data), [{ accepted: true }]);
  // One that can not be handed over is refused before anything is waited for: nothing on its way in is held back or cut for it.
  const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'at once' });
  for (const [toAccountId, why] of [['acc_2', /needs login$/], ['acc_1', /already runs on that account$/], ['acc_9', /^Error: no account acc_9$/]] as const) {
    const refused = assert.rejects(f.d.handoff({ sessionId: id, toAccountId }), why);
    assert.equal(f.d.session(id).handingOff, false, toAccountId);
    await refused;
  }
  f.d.accounts.must('acc_2').status = 'ready';
  const gone = await f.handedAtOnce('gone');
  await f.d.removeAccount('acc_2');
  gone.first.draw(BOX);
  await assert.rejects(gone.moved, /^Error: no account acc_2$/);
  assert.deepEqual([login.s, gone.s].map((s) => [s.info.state, s.info.accountId, s.pty !== null, s.handingOff]), [['busy', 'acc_1', true, false], ['idle', 'acc_1', true, false]]);
  assert.equal(f.claudes.length, 3, 'none was started again');
});

const MOVING = /^Error: a handoff of this session is already under way$/;
/** What the new claude is given while the node looks at its prompt box for a second. */
const givenAt = async (c: Claude) => { c.draw(BOX); await sleep(1000); return c.written; };

test('a prompt sent while a handoff is under way is refused with nothing typed, whoever sends it: its words would go with the claude that is stopped', async (t) => {
  const f = fixture(t);
  const h = await f.handedAtOnce('waits');
  await assert.rejects(h.s.submit('do the thing'), MOVING, 'while the handoff waits for its screen');
  h.first.draw(BOX);
  await h.moved;
  assert.deepEqual([h.first.written, await givenAt(f.claudes.at(-1)!)], [[], []]);
  // At its prompt box, its claude told to stop and still running for a moment, as Claude Code does.
  const s = await f.worker('stops', BOX, 'idle'), first = f.claudes.at(-1)!, end = first.end;
  first.end = () => {};
  const moved = f.d.handoff({ sessionId: s.id, toAccountId: 'acc_2' });
  for (const only of [{}, { hers: true }, { emptyBox: true }, { wait: false }]) await assert.rejects(s.submit('do the thing', only), MOVING, JSON.stringify(only));
  end();
  await moved;
  assert.deepEqual([first.written, await givenAt(f.claudes.at(-1)!)], [[], []]);
  const taken = s.submit('do the thing');
  await until(() => f.claudes.at(-1)!.written.includes(KEYS.enter));
  s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'do the thing' });
  assert.deepEqual(await taken, { accepted: true }, 'sent again, it goes in on the new account');
  // Between the two claudes, which takes no time here on Windows: none runs, and that is said the same way.
  await s.stop();
  await assert.rejects(s.submit('do the thing'), /^Error: session is not running$/);
  s.handingOff = true;
  await assert.rejects(s.submit('do the thing'), MOVING);
});

test('a prompt on its way in as a handoff begins is said to be cut, never taken or queued: its turn or its place in the queue ends with the claude that had it', async (t) => {
  const f = fixture(t);
  let sent!: Promise<unknown>;
  const pasted = async (s: ManagedSession, first: Claude) => { sent = s.submit('do the thing'); await until(() => first.written.length > 0); };
  // Pasted, its Enter not pressed yet: none is pressed any more, whether the handoff waits for the screen or was over before that Enter was due.
  const waits = await f.handedAtOnce('waits', pasted);
  assert.deepEqual(await sent, { accepted: false, cut: true });
  waits.first.draw(BOX);
  await waits.moved;
  const atBox = await f.worker('at its box', BOX, 'idle'), left = f.claudes.at(-1)!;
  await pasted(atBox, left);
  await f.d.handoff({ sessionId: atBox.id, toAccountId: 'acc_2' });
  assert.deepEqual(await sent, { accepted: false, cut: true });
  assert.deepEqual([waits.first, left, f.claudes.at(-1)!].map((c) => [c.written.length, c.written.includes(KEYS.enter)]), [[1, false], [1, false], [0, false]]);
  // Its Enter pressed, and taken while the handoff waits for the screen: that ends the wait, and the turn is cut.
  const entered = await f.handedAtOnce('entered', async (s, first) => { await pasted(s, first); await until(() => first.written.includes(KEYS.enter)); });
  entered.s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'do the thing' });
  assert.deepEqual(await sent, { accepted: false, cut: true });
  await entered.moved;
  assert.deepEqual([entered.s.info.accountId, entered.s.trust.given], ['acc_2', true], 'it took a prompt: past the question');
  // A question of its start opens over it: no Enter is held for a claude that is being stopped, and runs on for a moment.
  const asked = await f.handedAtOnce('asked', async (s, first) => { await pasted(s, first); });
  let end = asked.first.end;
  asked.first.end = () => {};
  asked.first.draw(TRUST);
  assert.deepEqual(await sent, { accepted: false, cut: true });
  end();
  await asked.moved;
  // In the queue of one at work: said at once, not once its wait to be taken ran out.
  const s = await f.worker('works', BOX, 'idle'), first = f.claudes.at(-1)!;
  s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'work' });
  end = first.end;
  first.end = () => {};
  sent = s.submit('and then this');
  first.draw(BOX.replace('❯ ', '❯ and then this'));
  await until(() => first.written.includes(KEYS.enter));
  first.draw(BOX);
  const waited = since(), moved = f.d.handoff({ sessionId: s.id, toAccountId: 'acc_2' });
  assert.deepEqual(await sent, { accepted: false, cut: true });
  assert.ok(waited() < 2000);
  end();
  await moved;
  assert.deepEqual(f.events.filter((e) => e.kind === 'session.submit.undelivered'), []);
});

test('the first prompt of a worker that is handed off just before or just after it is typed goes to the new account, once it is idle there, and only then is said to be sent', async (t) => {
  const f = fixture(t);
  /** A worker with a first prompt, typed 300 ms after it is idle, and its Enter 250 ms later. */
  const spawned = async (name: string) => {
    const { id } = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name, prompt: 'build it' });
    const s = f.d.session(id), first = f.claudes.at(-1)!;
    return { s, first, hook: (hook_event_name: string) => s.handleHook({ hook_event_name, prompt: 'build it' }), move: () => f.d.handoff({ sessionId: id, toAccountId: 'acc_2' }),
      said: () => f.events.filter((e) => e.session === id && e.kind.startsWith('session.initial-prompt')).map((e) => [e.kind, e.data]) };
  };
  /** Idle at its prompt box, this claude is given it, whole and once; taken, it is said to be sent. */
  const takes = async (w: Awaited<ReturnType<typeof spawned>>, c: Claude, name: string) => {
    assert.deepEqual(w.said(), [], name);
    c.draw(BOX);
    await until(() => c.written.includes(KEYS.enter));
    assert.deepEqual([c.written.length, /build it/.test(c.written[0])], [2, true], name);
    w.hook('UserPromptSubmit');
    await until(() => w.said().length > 0);
    assert.deepEqual(w.said(), [['session.initial-prompt', { accepted: true }]], name);
  };
  const next = (w: { s: ManagedSession }) => f.claudes.filter((c) => c.opts.args.includes(w.s.id)).at(-1)!;
  await Promise.all([
    ...(['paused', 'pasted', 'taken'] as const).map(async (name) => {
      const w = await spawned(name);
      w.hook('SessionStart');
      if (name === 'paused') await sleep(100); else await until(() => w.first.written.length === (name === 'pasted' ? 1 : 2));
      const moved = w.move();
      if (name === 'taken') w.hook('UserPromptSubmit'); else { await sleep(500); w.first.draw(BOX); }
      await moved;
      assert.equal(w.first.written.length, { paused: 0, pasted: 1, taken: 2 }[name], `${name}: what the claude it left was given`);
      await takes(w, next(w), name);
      assert.equal(w.s.info.accountId, 'acc_2');
    }),
    // Moved within those 300 ms: nothing is typed into the new claude while it starts, where its Enter could answer a question of that start.
    (async () => {
      const w = await spawned('at its box');
      w.first.draw(BOX);
      await until(() => w.s.trust.past);
      await w.move();
      await sleep(700);
      assert.deepEqual([w.first.written, next(w).written, w.s.info.state], [[], [], 'spawning']);
      await takes(w, next(w), 'at its box');
    })(),
  ]);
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
