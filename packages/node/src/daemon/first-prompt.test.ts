// A first prompt that still waited as its node ended: only that run knew that it was still to be typed. The next start says so of its session,
// and once to the hub, which then tells a task's worker again (hub tasks/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NodeToHub } from '@fleet/protocol';
import type { PtyExit, PtyProcess } from '@fleet/terminal';
import { saveState } from '../store/index.ts';
import { Daemon } from './daemon.ts';

/** Pids past any real one: a stop looks its pid up on the real computer. */
function spawner(): PtyProcess {
  const exits: Array<(e: PtyExit) => void> = [];
  let exit: PtyExit | null = null;
  return {
    pid: 2 ** 24 + Math.floor(Math.random() * 2 ** 20), get exit() { return exit; }, write() {}, resize() {},
    kill() { if (exit) return; exit = { exitCode: 0 }; for (const cb of exits) cb(exit); },
    onData: () => () => {}, onExit: (cb) => { exits.push(cb); return () => {}; },
  };
}

test('a node that starts again says of a session whose first prompt still waited that it did not go in, to the hub once, and keeps its words until the session takes them', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-first-')));
  const acc = { id: 'acc_1', nodeId: 'node_t', name: 'main', configDir: path.join(dir, 'acc'), status: 'ready' as const, usage: null, adopted: false };
  fs.mkdirSync(path.join(dir, 'work'));
  saveState(path.join(dir, 'data', 'state.json'), { nodeId: 'node_t', accounts: [acc as never], sessions: [] });
  const node = () => {
    const d = new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [path.join(dir, 'work')], claudeBin: process.execPath, maxSessions: 8, version: '0' }, spawner);
    const told: unknown[] = [];
    (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => { if (m.t === 'event' && m.event.kind.startsWith('session.initial-prompt')) told.push([m.event.kind, m.event.data]); };
    d.accounts.refresh = async (id) => d.accounts.must(id); // `claude auth status` of a claude that is none
    return { d, told };
  };
  const [first, second, third] = [node(), node(), node()], why = 'Fleet on its computer was started again before anything said that it was taken';
  try {
    await first.d.start();
    const { id } = await first.d.spawn({ accountId: 'acc_1', cwd: path.join(dir, 'work'), role: 'worker', autoRotate: false, cols: 100, rows: 30, prompt: 'build the login page' } as never);
    await first.d.shutdown();
    assert.deepEqual([first.d.session(id).info.firstPrompt, first.told], [{ text: 'build the login page', why: null }, []], 'nothing is said of it as the node ends: it is not known yet that it is lost');
    await second.d.start();
    assert.deepEqual([second.d.session(id).info.firstPrompt, second.told], [{ text: 'build the login page', why }, [['session.initial-prompt.skipped', { reason: why }]]]);
    await second.d.shutdown();
    await third.d.start();
    assert.deepEqual([third.d.session(id).info.firstPrompt, third.told], [{ text: 'build the login page', why }, []]);
    third.d.session(id).handleHook({ hook_event_name: 'UserPromptSubmit', prompt: 'build the login page' });
    assert.equal(third.d.session(id).info.firstPrompt, null);
  } finally {
    for (const n of [first, second, third]) await n.d.shutdown().catch(() => undefined);
    for (const s of (first.d as unknown as { sessions: Map<string, { dispose(): void }> }).sessions.values()) s.dispose(); // its wait would keep this process
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
