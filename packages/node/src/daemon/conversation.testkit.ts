// For the tests of which conversation a start goes on in: a computer with the real Daemon, its own state.json and a stub PTY. Claude Code itself is played by the test:
// its hooks, its transcripts, and what it prints.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { transcriptPath } from '@fleet/claude';
import type { NodeToHub } from '@fleet/protocol';
import type { PtyExit, PtyOptions, PtyProcess } from '@fleet/terminal';
import type { ResourceReader } from '../resources/index.ts';
import type { ManagedSession } from '../session/index.ts';
import { loadState, saveState } from '../store/index.ts';
import { sleep } from '../util.ts';
import { Daemon } from './daemon.ts';

/** Claude Code's ids: a copy it made, a conversation a `/clear` began, and others. */
export const COPY = 'c0ffee00-0000-4000-8000-0000000000c1', CLEARED = 'c0ffee00-0000-4000-8000-0000000000c2', THIRD = 'c0ffee00-0000-4000-8000-0000000000c3';
export const BOX = `\x1b[2J\x1b[H${'─'.repeat(60)}\r\n❯ \r\n${'─'.repeat(60)}\r\n  ? for shortcuts`;
/** Claude Code's `/usage`: 72% of the week, 41% of the five hours. */
export const PANEL = '\x1b[2J\x1b[H  Settings  Status   Config   Usage   Stats\r\n  Current session\r\n  ███   41% used\r\n  Resets 3pm (UTC)\r\n  Current week (all models)\r\n  ██████   72% used\r\n  Resets Dec 16 at 10pm (UTC)\r\n  ←/→ to switch · esc to close';
/** Waits until something is so, a minute at most. */
export const until = async (what: () => boolean) => { for (let n = 0; n < 3000 && !what(); n++) await sleep(20); if (!what()) throw new Error(`never came: ${what}`); };
/** `written`: what was typed into it. */
type Run = { opts: PtyOptions; written: string[]; prints(text: string): void; end(code?: number): void };
/** What Claude Code prints, and ends with status 1, where the conversation it is to resume runs in the background. */
export const REFUSED = 'This session is running in the background (c0ffee00). To open it, run: claude attach c0ffee00\r\n';
/** What it prints where a transcript holds no conversation. */
export const NONE = 'No conversation found with session ID: c0ffee00\r\n';

/** A computer with two accounts, on which nodes start one after another on the same data dir. */
export function computer(t: { after(f: () => Promise<void>): void }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-conversation-'))), work = path.join(dir, 'work'), state = path.join(dir, 'data', 'state.json');
  fs.mkdirSync(work);
  const accounts = ['acc_1', 'acc_2'].map((id) => ({ id, nodeId: 'node_t', name: id, configDir: path.join(dir, id), status: 'ready' as const, usage: null, adopted: false }));
  saveState(state, { nodeId: 'node_t', accounts: accounts as never, sessions: [] });
  const runs: Run[] = [], events: Array<{ sessionId?: string | null; accountId?: string | null; kind: string; data: Record<string, unknown> }> = [];
  let pid = 2 ** 25; // past any real one: a stop looks its pid up on the real computer
  const spawner = (opts: PtyOptions): PtyProcess => {
    const exits: Array<(e: PtyExit) => void> = [], reads: Array<(d: string) => void> = [];
    const written: string[] = [];
    let exit: PtyExit | null = null;
    const end = (code = 0) => { if (exit) return; exit = { exitCode: code }; for (const cb of exits) cb(exit); };
    runs.push({ opts, written, end, prints: (text) => { for (const cb of reads) cb(text); } });
    return { pid: ++pid, get exit() { return exit; }, write: (d) => { written.push(d); }, resize() {}, kill: () => end(), onData: (cb) => { reads.push(cb); return () => {}; }, onExit: (cb) => { exits.push(cb); return () => {}; } };
  };
  /** What `claude auth status` says of each account's folder, and how often it was asked. */
  const logins = new Map<string, string | null>(), asked: string[] = [];
  const asks: Daemon['accounts']['authStatus'] = async (_, configDir) => { asked.push(path.basename(configDir)); return { loggedIn: true, email: logins.get(configDir) ?? null, plan: null, loginExpiresAt: null }; };
  let d: Daemon | null = null;
  const end = async () => { await d?.shutdown(); for (const s of d?.sessions.values() ?? []) s.dispose(); d = null; };
  t.after(async () => { await end(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 }); });
  /** The node starts, or starts again: what the one before saved, it resumes. `reader`: the computer it asks what is taken and free; absent, this one. */
  const node = async (more: Partial<ConstructorParameters<typeof Daemon>[0]> = {}, reader?: ResourceReader) => {
    await end();
    d = new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [work], claudeBin: process.execPath, maxSessions: 8, version: '0', ...more }, spawner, reader);
    (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => { if (m.t === 'event') events.push(m.event); };
    d.accounts.authStatus = asks;
    await d.start();
    return d;
  };
  const file = (id: string, account = 'acc_1') => transcriptPath(path.join(dir, account), work, id);
  /** Something is said there: Claude Code writes the transcript. */
  const said = (id: string, account?: string) => { fs.mkdirSync(path.dirname(file(id, account)), { recursive: true }); fs.appendFileSync(file(id, account), `{"in":"${id}"}\n`); };
  /** Its transcript was last written so many seconds ago. */
  const wrote = (id: string, ago: number) => { const at = Date.now() / 1000 - ago; fs.utimesSync(file(id), at, at); };
  /** An account is logged in as somebody else (null: with no address told), in its folder and not through Fleet: the node knows once it asks. */
  const logsIn = (account: string, email: string | null) => { logins.set(path.join(dir, account), email); };
  /** The node starts on what one from before this saved: of a session's conversations, Claude Code's last word on the transcript and no more, and not whom it was started as. */
  const older = async () => {
    await end();
    const st = loadState(state);
    saveState(state, { ...st, sessions: st.sessions.map(({ conversations: _, login: __, ...was }) => was) });
    return node();
  };
  const starts = (s: ManagedSession, source: string, id: string, account?: string) => s.handleHook({ hook_event_name: 'SessionStart', source, session_id: id, transcript_path: file(id, account) });
  /** `/clear` or `/resume`, with both its hooks: the end of the conversation it was typed in, then the start of the one it began or chose. */
  const leaves = (s: ManagedSession, reason: 'clear' | 'resume', from: string, to: string) => { s.handleHook({ hook_event_name: 'SessionEnd', reason, session_id: from, transcript_path: file(from) }); starts(s, reason, to); };
  const clears = (s: ManagedSession, from: string, to: string) => leaves(s, 'clear', from, to), resumes = (s: ManagedSession, from: string, to: string) => leaves(s, 'resume', from, to);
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
  return { dir, work, state, accounts, runs, events, node, logsIn, asks, asked, older, file, said, wrote, starts, clears, resumes, prompted, spawn, forked, moves, how, last: () => runs.at(-1)! };
}
