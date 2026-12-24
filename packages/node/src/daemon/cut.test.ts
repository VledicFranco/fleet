// What a start of the node says of the sessions it resumes: what its last run's end cut of their work (`session.resumed` `cut`), through the
// real Daemon, its own state.json and a stub PTY. The hub takes the work up again from that (hub cuts/).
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

/** Pids past any real one: a stop looks its pid up on the real computer. */
function spawner(o: PtyOptions): PtyProcess {
  const exits: Array<(e: PtyExit) => void> = [];
  let exit: PtyExit | null = null;
  void o;
  return {
    pid: 2 ** 24 + Math.floor(Math.random() * 2 ** 20), get exit() { return exit; }, write() {}, resize() {},
    kill() { if (exit) return; exit = { exitCode: 0 }; for (const cb of exits) cb(exit); },
    onData: () => () => {}, onExit: (cb) => { exits.push(cb); return () => {}; },
  };
}

/** A node on `dir`, and the events it tells the hub. */
function node(dir: string) {
  const d = new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [path.join(dir, 'work')], claudeBin: process.execPath, maxSessions: 8, version: '0' }, spawner);
  const events: Array<{ kind: string; sessionId?: string | null; data: Record<string, unknown> }> = [];
  (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => { if (m.t === 'event') events.push(m.event); };
  d.accounts.refresh = async (id) => d.accounts.must(id); // `claude auth status` of a claude that is none
  /** What it says of each as it resumes it; `cutAt`, when it was last seen at work, by itself. */
  const said = (part: (data: Record<string, unknown>) => unknown) => Object.fromEntries(events.filter((e) => e.kind === 'session.resumed').map((e) => [d.session(e.sessionId!).info.name, part(e.data)]));
  return { d, resumed: () => said(({ cutAt: _, ...data }) => data), cutAt: () => said((data) => data.cutAt) };
}

test('a node that starts again says of each session it resumes whether its turn or a question was cut, once, and of one without its conversation that it is gone', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-cut-')));
  const file = path.join(dir, 'data', 'state.json'), acc = { id: 'acc_1', nodeId: 'node_t', name: 'main', configDir: path.join(dir, 'acc'), status: 'ready' as const, usage: null, adopted: false };
  fs.mkdirSync(path.join(dir, 'work'));
  saveState(file, { nodeId: 'node_t', accounts: [acc as never], sessions: [] });
  const first = node(dir), second = node(dir), third = node(dir);
  try {
    await first.d.start();
    const spawn = async (name: string, ...hooks: Array<Record<string, unknown>>) => {
      const s = first.d.session((await first.d.spawn({ accountId: 'acc_1', cwd: path.join(dir, 'work'), role: 'worker', name })).id);
      for (const h of [{ hook_event_name: 'SessionStart' }, ...hooks]) s.handleHook(h);
      const transcript = transcriptOf(s.info, acc.configDir, s.id);
      fs.mkdirSync(path.dirname(transcript), { recursive: true });
      if (name !== 'new') fs.writeFileSync(transcript, '{}\n');
      return s;
    };
    const prompt = { hook_event_name: 'UserPromptSubmit', prompt: 'build it' };
    await spawn('works', prompt);
    await spawn('asks', prompt, { hook_event_name: 'PermissionRequest', tool_name: 'Write', tool_input: { file_path: 'x.txt' } });
    await spawn('done', prompt, { hook_event_name: 'Stop', last_assistant_message: 'done' });
    await spawn('new', prompt);
    await first.d.shutdown();
    assert.deepEqual(loadState(file).sessions.map((s) => [s.info.name, s.cut]), [['works', 'turn'], ['asks', 'question'], ['done', undefined], ['new', 'turn']]);

    const saved = Object.fromEntries(loadState(file).sessions.map((s) => [s.info.name, s.info.updatedAt]));
    await second.d.start();
    assert.deepEqual(second.cutAt(), { works: saved.works, asks: saved.asks, done: undefined, new: saved.new }, 'when each was last seen at work');
    const again = { reason: 'node-restart' };
    assert.deepEqual(second.resumed(), { works: { ...again, cut: 'turn' }, asks: { ...again, cut: 'question' }, done: again, new: { ...again, cut: 'turn', fresh: true } });
    await second.d.shutdown();
    await third.d.start();
    assert.deepEqual(third.resumed(), { works: again, asks: again, done: again, new: again }, 'nothing was at work since: the next start cuts nothing');
  } finally {
    await Promise.all([first, second, third].map((n) => n.d.shutdown()));
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 });
  }
});

for (const [how, handoff] of [['', false], [', nor one whose Stop came while a handoff was ending its claude', true]] as const) test(`a session that was being stopped for good as its node died is not said to be cut${how}`, async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-cut-')));
  fs.mkdirSync(path.join(dir, 'work'));
  const file = path.join(dir, 'data', 'state.json');
  saveState(file, { nodeId: 'node_t', accounts: ['acc_1', 'acc_2'].map((id) => ({ id, nodeId: 'node_t', name: id, configDir: path.join(dir, id), status: 'ready' }) as never), sessions: [] });
  const n = node(dir);
  try {
    await n.d.start();
    const s = n.d.session((await n.d.spawn({ accountId: 'acc_1', cwd: path.join(dir, 'work'), role: 'worker', name: 'w' })).id);
    s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'build it' });
    const end = s.pty!.kill;
    let asked = false;
    s.pty!.kill = () => { asked = true; }; // it takes its time to end
    const saved = async (cut: string | undefined) => { for (let i = 0; i < 100 && loadState(file).sessions[0]?.cut !== cut; i++) await new Promise((r) => setTimeout(r, 20)); return loadState(file).sessions[0]; };
    assert.equal((await saved('turn')).cut, 'turn');
    const moved = handoff ? assert.rejects(n.d.handoff({ sessionId: s.id, toAccountId: 'acc_2' }), /^Error: the session was stopped during the handoff$/) : null;
    if (handoff) { while (!asked) await new Promise((r) => setTimeout(r, 20)); await new Promise((r) => setTimeout(r, 300)); assert.equal(loadState(file).sessions[0].cut, 'turn', 'the next one goes on with it'); }
    moved?.catch(() => undefined);
    s.stop().catch(() => undefined);
    const after = await saved(undefined);
    assert.deepEqual([after.info.state, after.cut], ['busy', undefined], 'written down as the stop begins, not once it is over');
    end();
    await moved;
  } finally {
    await n.d.shutdown();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 });
  }
});
