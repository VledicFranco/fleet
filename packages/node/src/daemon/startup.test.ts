// A node stopped while it is still starting keeps what the last run saved (ADR-016): its accounts are refreshed, and
// saved, before its sessions are read back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionInfo } from '@fleet/protocol';
import { loadState, saveState } from '../store/index.ts';
import { Daemon } from './daemon.ts';

test('a node stopped while it starts does not save an empty list over its sessions', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-startup-')));
  const file = path.join(dir, 'state.json');
  const info = { id: 's1', nodeId: 'node_t', accountId: 'acc_1', name: 'w', role: 'worker', state: 'busy' } as SessionInfo;
  const acc = { id: 'acc_1', nodeId: 'node_t', name: 'main', configDir: path.join(dir, 'acc'), status: 'ready' as const };
  saveState(file, { nodeId: 'node_t', accounts: [acc], sessions: [{ info }] });
  const d = new Daemon({ name: 't', dataDir: dir, hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [dir], claudeBin: path.join(dir, 'none'), maxSessions: 8, version: '0' });
  try {
    // As start() is when it has the data dir and waits for `claude auth status`: no session is back yet.
    await (d as unknown as { lock: { acquire(): Promise<void> } }).lock.acquire();
    d.accounts.load([acc]);
    await d.shutdown();
    assert.deepEqual(loadState(file).sessions.map((s) => s.info.id), ['s1']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
