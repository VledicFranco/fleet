// Which conversation a start goes on in (docs/spec.md «The conversation a session is in»), through the real Daemon, its own state.json and a stub PTY: the
// one Claude Code's hooks last named, on every way a session is started again. Claude Code itself is played by the test: its hooks, and its transcripts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { transcriptPath } from '@fleet/claude';
import type { NodeToHub } from '@fleet/protocol';
import type { PtyExit, PtyOptions, PtyProcess } from '@fleet/terminal';
import type { ManagedSession } from '../session/index.ts';
import { loadState, saveState, type PersistedSession } from '../store/index.ts';
import { Daemon } from './daemon.ts';

/** Claude Code's ids: a copy it made, a conversation a `/clear` began, and others. */
const COPY = 'c0ffee00-0000-4000-8000-0000000000c1', CLEARED = 'c0ffee00-0000-4000-8000-0000000000c2', THIRD = 'c0ffee00-0000-4000-8000-0000000000c3';
const BOX = `\x1b[2J\x1b[H${'─'.repeat(60)}\r\n❯ \r\n${'─'.repeat(60)}\r\n  ? for shortcuts`;
type Run = { opts: PtyOptions; prints(text: string): void; end(code?: number): void };
/** What Claude Code prints, and ends with status 1, where the conversation it is to resume runs in the background. */
const REFUSED = 'This session is running in the background (c0ffee00). To open it, run: claude attach c0ffee00\r\n';
/** What it prints where a transcript holds no conversation. */
const NONE = 'No conversation found with session ID: c0ffee00\r\n';

/** A computer with two accounts, on which nodes start one after another on the same data dir. */
function computer(t: { after(f: () => Promise<void>): void }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-conversation-'))), work = path.join(dir, 'work'), state = path.join(dir, 'data', 'state.json');
  fs.mkdirSync(work);
  const accounts = ['acc_1', 'acc_2'].map((id) => ({ id, nodeId: 'node_t', name: id, configDir: path.join(dir, id), status: 'ready' as const, usage: null, adopted: false }));
  saveState(state, { nodeId: 'node_t', accounts: accounts as never, sessions: [] });
  const runs: Run[] = [], events: Array<{ kind: string; data: Record<string, unknown> }> = [];
  let pid = 2 ** 25; // past any real one: a stop looks its pid up on the real computer
  const spawner = (opts: PtyOptions): PtyProcess => {
    const exits: Array<(e: PtyExit) => void> = [], reads: Array<(d: string) => void> = [];
    let exit: PtyExit | null = null;
    const end = (code = 0) => { if (exit) return; exit = { exitCode: code }; for (const cb of exits) cb(exit); };
    runs.push({ opts, end, prints: (text) => { for (const cb of reads) cb(text); } });
    return { pid: ++pid, get exit() { return exit; }, write() {}, resize() {}, kill: () => end(), onData: (cb) => { reads.push(cb); return () => {}; }, onExit: (cb) => { exits.push(cb); return () => {}; } };
  };
  let d: Daemon | null = null;
  const end = async () => { await d?.shutdown(); for (const s of d?.sessions.values() ?? []) s.dispose(); d = null; };
  t.after(async () => { await end(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 }); });
  /** The node starts, or starts again: what the one before saved, it resumes. */
  const node = async (more: Partial<ConstructorParameters<typeof Daemon>[0]> = {}) => {
    await end();
    d = new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [work], claudeBin: process.execPath, maxSessions: 8, version: '0', ...more }, spawner);
    (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => { if (m.t === 'event') events.push(m.event); };
    d.accounts.refresh = async (id) => d!.accounts.must(id); // `claude auth status` of a claude that is none
    await d.start();
    return d;
  };
  const file = (id: string, account = 'acc_1') => transcriptPath(path.join(dir, account), work, id);
  /** Something is said there: Claude Code writes the transcript. */
  const said = (id: string, account?: string) => { fs.mkdirSync(path.dirname(file(id, account)), { recursive: true }); fs.appendFileSync(file(id, account), `{"in":"${id}"}\n`); };
  const starts = (s: ManagedSession, source: string, id: string, account?: string) => s.handleHook({ hook_event_name: 'SessionStart', source, session_id: id, transcript_path: file(id, account) });
  const prompted = (s: ManagedSession, id: string) => s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'x', session_id: id, transcript_path: file(id) });
  const spawn = async (name: string, more = {}) => {
    const s = d!.session((await d!.spawn({ accountId: 'acc_1', cwd: work, role: 'worker', name, ...more })).id);
    starts(s, 'startup', s.id);
    return s;
  };
  /** A session that spoke in its first conversation, and that Claude Code then has in a copy of it, where more was said. */
  const forked = async (name: string, more = {}) => {
    const s = await spawn(name, more);
    said(s.id);
    starts(s, 'fork', COPY);
    said(COPY);
    return s;
  };
  /** Handed over once its prompt box was seen, as the owner or a rotation does. */
  const moves = (s: ManagedSession, toAccountId: string) => {
    runs.findLast((r) => r.opts.args.includes(s.info.name))!.prints(BOX);
    return d!.handoff({ sessionId: s.id, toAccountId });
  };
  /** How the last claude, or the one of session `name`, was started. */
  const how = (name?: string) => runs.map((r) => r.opts.args).findLast((a) => !name || a[a.indexOf('-n') + 1] === name)!.slice(0, 2);
  return { dir, work, state, accounts, runs, events, node, file, said, starts, prompted, spawn, forked, moves, how, last: () => runs.at(-1)! };
}

test('a session whose conversation goes on in a copy of Claude Code\'s goes on there at every start: a revive, Lysica\'s new launch, the node\'s restart, also of one an older node saved, and a move to another account and back', async (t) => {
  const c = computer(t), d = await c.node();
  const s = await c.forked('w', { role: 'supervisor', mcp: { hubUrl: 'http://hub', apiToken: 't1' }, appendSystemPrompt: 'charter 1' });
  assert.deepEqual(c.how(), ['--session-id', s.id]);
  c.last().end(1);
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', COPY], 'a revive');
  assert.ok(c.last().opts.args.join(' ').includes(s.id), 'its command line still names the session: what a crash leaves of it is known by that (reaper.ts)');
  c.starts(s, 'resume', COPY);
  await s.stop();
  d.revive({ sessionId: s.id, mcp: { hubUrl: 'http://hub', apiToken: 't2' }, appendSystemPrompt: 'charter 2' });
  assert.deepEqual(c.how(), ['--resume', COPY], 'a new launch of hers');
  c.starts(s, 'resume', COPY);

  await c.node();
  assert.deepEqual(c.how(), ['--resume', COPY], 'the node started again');
  // As a node from before this saved it: Claude Code's last word on the transcript, and no more.
  const older = async (sessions: PersistedSession[]) => { await c.node(); const st = loadState(c.state); return { ...st, sessions }; };
  const { conversations, ...saved } = loadState(c.state).sessions[0];
  assert.deepEqual(conversations, [s.id, COPY]);
  const file = await older([saved]);
  await c.node().then((x) => x.shutdown());
  saveState(c.state, file);
  const n = await c.node();
  assert.deepEqual(c.how(), ['--resume', COPY], 'one an older node saved, at its first start here');

  const moved = n.session(s.id);
  c.starts(moved, 'resume', COPY);
  await c.moves(s, 'acc_2');
  assert.deepEqual([c.how(), c.last().opts.env.CLAUDE_CONFIG_DIR], [['--resume', COPY], path.join(c.dir, 'acc_2')], 'on another account');
  assert.equal(fs.readFileSync(c.file(COPY, 'acc_2'), 'utf8'), `{"in":"${COPY}"}\n`);
  assert.equal(fs.existsSync(c.file(s.id, 'acc_2')), false, 'under its own name, not as the session\'s first');
  c.starts(moved, 'resume', COPY, 'acc_2');
  c.said(COPY, 'acc_2');
  await c.moves(s, 'acc_1');
  assert.deepEqual(c.how(), ['--resume', COPY], 'and back');
  assert.equal(fs.readFileSync(c.file(COPY), 'utf8').split('\n').length, 3, 'with what was said on the other');
  assert.equal(fs.readFileSync(c.file(s.id), 'utf8'), `{"in":"${s.id}"}\n`, 'the first one is left as it was');
});

test('a copy whose transcript is not there is no conversation to go on in: the one before it is, which is not always the session\'s first', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.spawn('w');
  const again = () => { c.last().end(1); d.revive({ sessionId: s.id }); return c.how(); };
  c.said(s.id);
  c.starts(s, 'fork', COPY); // nothing was written there yet
  assert.deepEqual(again(), ['--resume', s.id]);
  c.starts(s, 'resume', s.id);
  c.starts(s, 'clear', CLEARED);
  c.said(CLEARED);
  c.starts(s, 'fork', COPY);
  assert.deepEqual(again(), ['--resume', CLEARED], 'not the one that was cleared');
  c.said(COPY); // written after all: nobody went on there
  assert.deepEqual(again(), ['--resume', CLEARED]);
});

test('after a /clear a start goes on in the conversation it began, and before anything was said there in a new one under its id: what was cleared does not come back, also over the node\'s restart and on another account', async (t) => {
  const c = computer(t);
  let d = await c.node(), s = await c.spawn('w');
  c.said(s.id);
  c.starts(s, 'clear', CLEARED);
  for (const what of ['a revive', 'and one more, with nothing said between']) {
    c.last().end(1);
    d.revive({ sessionId: s.id });
    assert.deepEqual(c.how(), ['--session-id', CLEARED], what);
    c.starts(s, 'startup', CLEARED);
  }
  d = await c.node();
  assert.deepEqual(c.how(), ['--session-id', CLEARED], 'the node started again');
  s = d.session(s.id);
  const moved = await c.moves(s, 'acc_2');
  assert.deepEqual([c.how(), moved.accountId, fs.existsSync(path.join(c.dir, 'acc_2', 'projects'))], [['--session-id', CLEARED], 'acc_2', false], 'on another account, with nothing copied');
  c.starts(s, 'startup', CLEARED, 'acc_2');
  c.said(CLEARED, 'acc_2');
  await c.node();
  assert.deepEqual(c.how(), ['--resume', CLEARED], 'once something was said');
});

test('only a plain session id of a transcript in this account\'s projects folder is gone on in; anything else a hook names leaves it as it was', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.spawn('w');
  c.said(s.id);
  const names = (transcript_path: unknown, source = 'resume') => {
    s.handleHook({ hook_event_name: 'SessionStart', source, transcript_path });
    c.last().end(1);
    d.revive({ sessionId: s.id });
    return c.how();
  };
  const folder = path.dirname(c.file(s.id)), there = (name: string, dir = folder) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), '{}\n'); return path.join(dir, name); };
  const own = ['--resume', s.id];
  for (const name of ['--dangerously-skip-permissions.jsonl', '-c.jsonl', `${COPY} --bare.jsonl`, `${CLEARED.toUpperCase()}.jsonl`, `x${COPY}.jsonl`, `${COPY}.txt`, 'notes.jsonl', '.jsonl']) assert.deepEqual(names(there(name)), own, name);
  for (const not of [undefined, null, 7, '', ['x'], { toString: 'x' }, `${folder}\0/${COPY}.jsonl`]) assert.deepEqual(names(not), own, String(JSON.stringify(not)));
  assert.deepEqual(names('not-an-id.jsonl', 'clear'), own, 'nor is anything cleared by a hook that names no conversation');
  for (const dir of [path.join(c.dir, 'elsewhere'), path.dirname(c.file(COPY, 'acc_2')), path.join(c.dir, 'acc_1'), path.join(c.dir, 'acc_1', 'projects'), path.join(folder, 'deeper')]) assert.deepEqual(names(there(`${THIRD}.jsonl`, dir)), own, dir);
  assert.deepEqual(names(`${folder}/../../../elsewhere/${THIRD}.jsonl`), own);
  // (A folder Claude Code named otherwise than Fleet would, as it does with a long path, or moved the session's transcript to: `--resume` looks through them all.)
  assert.deepEqual(names(there(`${COPY}.jsonl`, path.join(c.dir, 'acc_1', 'projects', '-another-name'))), ['--resume', COPY]);
});

test('a copy that runs in the background tells its own starts here: the next prompt taken in the terminal says that the session is where it was; an agent started beside it is never gone on in', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.spawn('w');
  const again = () => { c.last().end(1); d.revive({ sessionId: s.id }); return c.how(); };
  c.prompted(s, s.id);
  c.said(s.id);
  c.starts(s, 'fork', COPY); // `/fork`
  c.said(COPY);
  c.prompted(s, COPY);
  c.prompted(s, s.id);
  c.prompted(s, COPY); // the copy's next one, in the background
  assert.deepEqual(again(), ['--resume', s.id]);
  c.starts(s, 'startup', THIRD);
  c.said(THIRD);
  c.prompted(s, THIRD);
  assert.deepEqual(again(), ['--resume', s.id]);
});

test('where Claude Code says that a conversation runs in the background, and ends, the one before it is gone on in, and the session never shows as ended; with none before it there, or on any other end, its end is an end and it stays where it was', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.forked('w');
  const was = c.runs.length;
  c.last().end(0);
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', COPY]);
  const ended = () => c.events.filter((e) => e.kind === 'session.exited').length, before = ended();
  const refuses = () => { c.last().prints(REFUSED.slice(0, 50)); c.last().prints(REFUSED.slice(50)); c.last().end(1); };
  refuses();
  assert.deepEqual([c.how(), c.runs.length - was, s.info.state, ended() - before], [['--resume', s.id], 2, 'spawning', 0]);
  refuses();
  assert.deepEqual([c.runs.length - was, s.info.state, ended() - before], [2, 'exited', 1], 'none before it');
  // On an account where only the last one is, as after a move: nothing begins anew in its place.
  d.revive({ sessionId: s.id });
  c.starts(s, 'resume', s.id);
  c.starts(s, 'fork', COPY);
  await c.moves(s, 'acc_2');
  const moved = c.runs.length;
  refuses();
  assert.deepEqual([c.how(), c.runs.length, s.info.state], [['--resume', COPY], moved, 'exited']);
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', COPY]);
  await c.moves(s, 'acc_1');

  // One that had begun, that somebody stopped, that a signal ended, that left, and one that could not start for another reason.
  const over: Array<[string, () => unknown]> = [
    ['begun', () => { c.starts(s, 'resume', COPY); refuses(); }], ['stopped', () => s.stop()], ['killed', () => { c.last().prints(REFUSED); c.last().end(137); }], ['left', () => c.last().end(0)], ['broken', () => { c.last().prints('Error: out of memory\r\n'); c.last().end(1); }],
  ];
  for (const [what, end] of over) {
    d.revive({ sessionId: s.id });
    c.starts(s, 'resume', s.id);
    c.starts(s, 'fork', COPY);
    c.last().end(0);
    d.revive({ sessionId: s.id });
    assert.deepEqual(c.how(), ['--resume', COPY], what);
    const n = c.runs.length;
    await end();
    assert.deepEqual([c.runs.length, s.info.state], [n, 'exited'], what);
  }
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', COPY], 'and it is where it was');
});

test('where Claude Code finds no conversation in the transcript of what a /clear began, an empty one begins under a new id, and the cleared one does not come back; in that of a copy, the one before it is gone on in; the session\'s own first one ends, as it did', async (t) => {
  const c = computer(t), d = await c.node(), s = await c.forked('w');
  const none = () => { c.last().prints(NONE); c.last().end(1); };
  c.last().end(0);
  d.revive({ sessionId: s.id });
  none();
  assert.deepEqual(c.how(), ['--resume', s.id]);
  none();
  assert.deepEqual([c.how(), s.info.state], [['--resume', s.id], 'exited']);
  d.revive({ sessionId: s.id });
  c.starts(s, 'resume', s.id);
  c.starts(s, 'clear', CLEARED);
  c.said(CLEARED);
  c.last().end(0);
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', CLEARED]);
  none();
  const [flag, id] = c.how();
  assert.equal(flag, '--session-id');
  assert.ok(![s.id, CLEARED, COPY].includes(id) && s.info.state === 'spawning', id);
  c.starts(s, 'startup', id);
  c.said(id);
  c.last().end(0);
  d.revive({ sessionId: s.id });
  assert.deepEqual(c.how(), ['--resume', id]);
});

test('two sessions never go on in one conversation: one that went over to another\'s stays out of it while that one is there, at a revive and as the node starts both, whichever comes first', async (t) => {
  const c = computer(t);
  let d = await c.node();
  const first = await c.spawn('first'), second = await c.spawn('second');
  for (const s of [first, second]) c.said(s.id);
  const back = (s: ManagedSession) => { c.runs.findLast((r) => r.opts.args.includes(s.info.name))!.end(0); d.revive({ sessionId: s.id }); return c.how(); };
  c.starts(second, 'resume', first.id); // `/resume`, and the first one's conversation chosen
  c.starts(first, 'resume', second.id);
  assert.deepEqual(back(second), ['--resume', first.id], 'the first one is in another');
  assert.deepEqual(back(first), ['--resume', second.id]);
  c.starts(first, 'resume', first.id);
  assert.deepEqual(back(second), ['--resume', second.id], 'the first one is there');

  c.starts(second, 'resume', first.id);
  d = await c.node();
  assert.deepEqual([c.how('first'), c.how('second')], [['--resume', first.id], ['--resume', second.id]]);
  c.starts(d.session(first.id), 'resume', second.id);
  d = await c.node();
  assert.deepEqual([c.how('first'), c.how('second')], [['--resume', first.id], ['--resume', second.id]], 'the other way round');
  // Both in one that neither began: one of them goes on there, the other in its own.
  c.said(COPY);
  for (const id of [first.id, second.id]) c.starts(d.session(id), 'fork', COPY);
  d = await c.node();
  assert.deepEqual([c.how('first'), c.how('second')], [['--resume', first.id], ['--resume', COPY]]);
});

test('a session whose own conversation another one is in is not started into it: it says where it is open; once that one has ended, it is', async (t) => {
  const c = computer(t), d = await c.node(), first = await c.spawn('first'), second = await c.spawn('second');
  c.said(first.id);
  await first.stop();
  c.starts(second, 'resume', first.id);
  assert.throws(() => d.revive({ sessionId: first.id }), /^Error: could not revive first: its conversation is open in the session second: end that one first$/);
  assert.equal(first.info.state, 'exited');
  await second.stop();
  d.revive({ sessionId: first.id });
  assert.deepEqual(c.how(), ['--resume', first.id]);
});

test('a session moved to an account where another one has that conversation takes a copy of its own there, and leaves the other\'s file alone', async (t) => {
  const c = computer(t), d = await c.node(), first = await c.forked('first'), second = await c.spawn('second');
  c.starts(second, 'resume', COPY);
  await c.moves(first, 'acc_2');
  c.starts(first, 'resume', COPY, 'acc_2');
  await first.stop();
  c.said(COPY, 'acc_2');
  c.said(COPY);
  c.said(COPY);
  await c.moves(second, 'acc_2');
  const [flag, id] = c.how();
  assert.equal(flag, '--resume');
  assert.ok(![COPY, first.id, second.id].includes(id), id);
  assert.deepEqual([COPY, id].map((x) => fs.readFileSync(c.file(x, 'acc_2'), 'utf8').split('\n').length - 1), [2, 3]);
});

test('a session that goes over to a copy while a release is on trial, moves with it, or dies in it there, is gone on with in the copy when the release is taken back', async (t) => {
  const c = computer(t);
  let d = await c.node(), s = await c.spawn('w');
  c.said(s.id);
  d = await c.node({ onTrial: true } as never);
  s = d.session(s.id);
  c.starts(s, 'resume', s.id);
  c.starts(s, 'fork', COPY);
  c.said(COPY);
  c.last().end(1);
  d = await c.node();
  assert.deepEqual(c.how(), ['--resume', COPY], 'died there');
  d = await c.node({ onTrial: true } as never);
  s = d.session(s.id);
  c.starts(s, 'resume', COPY);
  await c.moves(s, 'acc_2');
  c.starts(s, 'resume', COPY, 'acc_2');
  c.last().end(1);
  await c.node();
  assert.deepEqual([c.how(), c.last().opts.env.CLAUDE_CONFIG_DIR], [['--resume', COPY], path.join(c.dir, 'acc_2')], 'moved, and died there');
});
