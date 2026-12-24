// A node that starts again knows the usage limits its sessions had gone on after, from its own state.json: a resumed conversation draws their
// notices again, and they are no news. Through the real Daemon, twice on one data dir, on a PTY that is none, which draws what the test says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NodeToHub } from '@fleet/protocol';
import type { PtyExit, PtyOptions, PtyProcess } from '@fleet/terminal';
import { loadState, saveState } from '../store/index.ts';
import { Daemon } from './daemon.ts';
import { transcriptOf } from './conversation.ts';

const OLD = "You've hit your session limit · resets 3am (UTC)", NEW = "You've hit your session limit · resets 8am (UTC)";
const RULE = '─'.repeat(60), BOX = `${RULE}\r\n❯ \r\n${RULE}\r\n  ? for shortcuts`;
const drawn = (...limits: string[]) => `\x1b[2J\x1b[H${limits.map((said) => `❯ go on\r\n  ⎿ \u00a0${said}\r\n\r\n`).join('')}${BOX}`;

/** A node on `dir`, what draws on its last session's terminal, and what it told the hub of its account. */
function node(dir: string) {
  let print = (_: string) => {};
  const spawner = (_: PtyOptions): PtyProcess => {
    const exits: Array<(e: PtyExit) => void> = [];
    let exit: PtyExit | null = null;
    return {
      pid: 2 ** 24 + Math.floor(Math.random() * 2 ** 20), get exit() { return exit; }, write() {}, resize() {}, // (a pid past any real one: a stop looks it up)
      kill() { if (exit) return; exit = { exitCode: 0 }; for (const cb of exits) cb(exit); },
      onData: (cb) => { print = cb as typeof print; return () => {}; }, onExit: (cb) => { exits.push(cb); return () => {}; },
    };
  };
  const d = new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [path.join(dir, 'work')], claudeBin: process.execPath, maxSessions: 8, version: '0' }, spawner);
  const told: unknown[] = [];
  (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => { if (m.t === 'event' && m.event.kind === 'account.depleted') told.push(m.event.data.reason); };
  d.accounts.refresh = async (id) => d.accounts.must(id); // `claude auth status` of a claude that is none
  return { d, told, draw: (...limits: string[]) => { print(drawn(...limits)); } };
}

test('a limit a session had gone on after is no news to a node that starts again, though the resumed conversation shows it: the session is at rest and its account ready; a file from before it was saved is read, and tells it', async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-limits-'))), file = path.join(dir, 'data', 'state.json');
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 }); });
  fs.mkdirSync(path.join(dir, 'work'));
  const acc = { id: 'acc_1', nodeId: 'node_t', name: 'main', configDir: path.join(dir, 'acc'), status: 'ready', usage: null, adopted: false } as never;
  saveState(file, { nodeId: 'node_t', accounts: [acc], sessions: [] });
  const run = async (f: (n: ReturnType<typeof node>) => Promise<void>) => { const n = node(dir); try { await n.d.start(); await f(n); } finally { await n.d.shutdown(); } };
  let id = '';
  await run(async (n) => {
    ({ id } = await n.d.spawn({ accountId: 'acc_1', cwd: path.join(dir, 'work'), role: 'worker', name: 'w' }));
    const s = n.d.session(id);
    s.handleHook({ hook_event_name: 'SessionStart' });
    n.draw(OLD);
    assert.ok(await s.waitFor((i) => i.state === 'limited', 3000));
    s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'go on' });
    s.handleHook({ hook_event_name: 'Stop', last_assistant_message: 'done' });
    assert.deepEqual([s.info.state, n.told], ['idle', [OLD]]);
    const transcript = transcriptOf(s.info, path.join(dir, 'acc'), id);
    fs.mkdirSync(path.dirname(transcript), { recursive: true });
    fs.writeFileSync(transcript, '{}\n');
    n.d.accounts.must('acc_1').status = 'ready';
  });
  /** What a node that starts on this file says of the session once its conversation is drawn, and what it told of its account. */
  const again = async (...limits: string[]) => {
    let was: unknown[] = [];
    await run(async (n) => {
      const s = n.d.session(id);
      n.draw(...limits);
      for (let i = 0; i < 150 && s.lastClass?.limit !== limits.at(-1); i++) await new Promise((r) => setTimeout(r, 20));
      was = [s.info.state, s.info.limitHit?.message ?? null, n.told];
    });
    return was;
  };
  const saved = loadState(file);
  assert.deepEqual(await again(OLD), ['idle', null, []]);
  assert.deepEqual(await again(OLD), ['idle', null, []], 'nor to the one after it');
  assert.deepEqual(await again(OLD, NEW), ['limited', NEW, [NEW]]);
  // A release before this one wrote the same but for that, and for the conversations it was in.
  const { pastLimits, conversations: _, ...before } = saved.sessions[0];
  assert.deepEqual([pastLimits, Object.keys(before).filter((k) => !['info', 'extras', 'cut'].includes(k))], [[OLD], []]);
  saveState(file, { ...saved, sessions: [before] });
  assert.deepEqual(await again(OLD), ['limited', OLD, [OLD]]);
});
