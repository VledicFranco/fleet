// A node stopped while it is still starting keeps what the last run saved (ADR-016): its sessions, and the processes it
// has yet to clean up. Its accounts are refreshed, and saved, before either is read back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionInfo } from '@fleet/protocol';
import { loadState, readProcs, saveState, writeProcs } from '../store/index.ts';
import { Daemon } from './daemon.ts';

test('a node stopped while it starts keeps its saved sessions and the list of leftover processes', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-startup-')));
  const file = path.join(dir, 'state.json');
  const info = { id: 's1', nodeId: 'node_t', accountId: 'acc_1', name: 'w', role: 'worker', state: 'busy' } as SessionInfo;
  const acc = { id: 'acc_1', nodeId: 'node_t', name: 'main', configDir: path.join(dir, 'acc'), status: 'ready' as const };
  const left = { s1: [{ pid: 2 ** 30, ppid: 1, pgid: 1, command: 'a dev server' }] };
  writeProcs(path.join(dir, 'procs.json'), left);
  fs.writeFileSync(path.join(dir, 'outbox.json.123.tmp'), '[');
  saveState(file, { nodeId: 'node_t', accounts: [acc], sessions: [{ info }] });
  const d = new Daemon({ name: 't', dataDir: dir, hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [dir], claudeBin: path.join(dir, 'none'), maxSessions: 8, version: '0' });
  try {
    // start() waits here for `claude auth status` until the test lets it go on.
    let answer!: () => void;
    const answered = new Promise<void>((r) => { answer = r; });
    const asked = new Promise<void>((r) => { d.accounts.refresh = async () => { r(); await answered; return acc; }; });
    const starting = d.start();
    await asked;
    await d.shutdown();
    assert.equal(d.sessions.size, 0);
    assert.deepEqual(readProcs(path.join(dir, 'procs.json')), left);
    assert.deepEqual(loadState(file).sessions.map((s) => s.info.id), ['s1']);
    answer();
    await starting; // ends there: no cleanup, no session, no link
    assert.equal(d.sessions.size, 0);
    assert.deepEqual(readProcs(path.join(dir, 'procs.json')), left);
    assert.deepEqual(loadState(file).sessions.map((s) => s.info.id), ['s1']);
    assert.equal(fs.existsSync(path.join(dir, 'outbox.json.123.tmp')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
