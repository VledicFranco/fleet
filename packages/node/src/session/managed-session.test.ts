import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionInfo } from '@fleet/protocol';
import type { PtyOptions } from '@fleet/terminal';
import { ManagedSession, type SessionHost } from './managed-session.ts';

function host(dir: string, claudeBin: string, spawned: PtyOptions[]): SessionHost {
  return {
    claudeBin,
    dataDir: dir,
    hookBaseUrl: () => 'http://127.0.0.1:1',
    spawner: (o) => { spawned.push(o); throw new Error('stub spawner'); },
    configDirFor: () => path.join(dir, 'account'),
    chainStatuslineFor: () => null,
    changed: () => {}, event: () => {}, hubReadsWhole: () => false, usage: () => {}, limit: () => {}, exited: () => {},
    launch: (x) => ({ mcpConfig: x.mcpConfig, appendSystemPrompt: x.appendSystemPrompt, allowedTools: x.allowedTools, env: {} }),
  };
}

const info = (cwd: string): SessionInfo => ({
  id: '00000000-0000-4000-8000-000000000001', nodeId: 'n', accountId: 'a', name: 'w', cwd, role: 'worker', state: 'spawning',
  createdAt: '', updatedAt: '', cols: 100, rows: 30, autoRotate: false, grant: 'observe',
});

test('a session spawns the claude its PATH lookup resolved, not the bare name (on Windows: claude.exe)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-session-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const file = path.join(bin, process.platform === 'win32' ? 'claude.exe' : 'claude');
  fs.writeFileSync(file, '', { mode: 0o755 });
  const savedPath = process.env.PATH;
  process.env.PATH = bin;
  try {
    const spawned: PtyOptions[] = [];
    const s = new ManagedSession(host(dir, 'claude', spawned), info(dir));
    assert.throws(() => s.start(false), (e: Error) => e.message === `could not start ${file}: stub spawner`);
    assert.equal(spawned[0]?.file, file);
  } finally {
    process.env.PATH = savedPath;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('no claude on the PATH is a readable error before anything is spawned', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-session-'));
  const savedPath = process.env.PATH;
  process.env.PATH = path.join(dir, 'empty');
  try {
    const spawned: PtyOptions[] = [];
    const s = new ManagedSession(host(dir, 'claude', spawned), info(dir));
    assert.throws(() => s.start(false), /claude binary not found: claude \(set FLEET_CLAUDE_BIN/);
    assert.equal(spawned.length, 0);
  } finally {
    process.env.PATH = savedPath;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('A-17: her long prompt carries its whole only while the hub on the link says it reads it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-session-'));
  try {
    const prompts: Array<Record<string, unknown>> = [];
    let reads = false;
    const h: SessionHost = { ...host(dir, 'claude', []), event: (_s, kind, data) => { if (kind === 'hook.UserPromptSubmit') prompts.push(data); }, hubReadsWhole: () => reads };
    const s = new ManagedSession(h, { ...info(dir), role: 'supervisor' });
    const prompt = 'a line of the list\n'.repeat(140);
    s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt });
    reads = true;
    s.handleHook({ hook_event_name: 'UserPromptSubmit', prompt });
    assert.deepEqual(prompts.map((d) => d.whole), [undefined, prompt]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
