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
    changed: () => {}, event: () => {}, usage: () => {}, limit: () => {}, exited: () => {},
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

const recorded = (f: string) => fs.readFileSync(new URL(`../../../claude/fixtures/${f}.txt`, import.meta.url), 'utf8');
const yes = (text: string) => text.replace('❯ No, exit', '  No, exit').replace('  Yes, I trust', '❯ Yes, I trust');
const ENTER = '\r', DOWN = '\x1b[B';

/** A session on a stub terminal: `show` replaces its screen and waits for it to be read; `keys` is what Fleet pressed. */
async function onStub(over: Partial<SessionInfo>, run: (x: { s: ManagedSession; keys: string[]; show: (text: string, clear?: boolean) => Promise<void> }) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-session-'));
  const keys: string[] = [];
  let data: (d: string) => void = () => {};
  const pty = { pid: 0, exit: null, write: (d: string) => { keys.push(d); }, resize: () => {}, kill: () => {}, onData: (cb: typeof data) => { data = cb; return () => {}; }, onExit: () => () => {} };
  const s = new ManagedSession({ ...host(dir, process.execPath, []), spawner: () => pty }, { ...info(dir), ...over });
  try {
    s.start(false);
    await run({ s, keys, show: async (text, clear = true) => {
      const before = s.lastClass;
      data(`${clear ? '\x1b[2J\x1b[H' : ''}${text.replace(/\r?\n/g, '\r\n')}`);
      while (s.lastClass === before) await new Promise((r) => setTimeout(r, 10));
    } });
  } finally {
    s.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('a moved session answers its new account\'s trust question, for a folder and for a repository, with Yes selected', { timeout: 10_000 }, async () => {
  for (const f of ['2.1.341/trust', '2.1.353/trust']) await onStub({}, async ({ s, keys, show }) => {
    s.autoTrustOnce = true;
    await show(recorded(f));
    assert.deepEqual(keys, [DOWN], `${f}: never Enter on "No, exit"`);
    await new Promise((r) => setTimeout(r, 650));
    await show(yes(recorded(f)));
    assert.deepEqual(keys, [DOWN, ENTER], f);
    assert.equal(s.autoTrustOnce, false);
  });
});

test('a computer whose clock steps back still gets its trust question answered', { timeout: 10_000 }, async (t) => {
  await onStub({}, async ({ s, keys, show }) => {
    s.autoTrustOnce = true;
    await show(recorded('2.1.353/trust'));
    assert.deepEqual(keys, [DOWN]);
    const real = Date.now;
    t.mock.method(Date, 'now', () => real() - 2_800); // what a Docker VM's clock did, every half minute
    await show(yes(recorded('2.1.353/trust')));
    while (keys.length < 2) await new Promise((r) => setTimeout(r, 20)); // nothing new on the screen: the look after the key presses Enter
    assert.deepEqual(keys, [DOWN, ENTER]);
  });
});

test('once a session has started, no text on its screen makes Fleet press a key: the unused answer is gone', { timeout: 10_000 }, async () => {
  await onStub({}, async ({ s, keys, show }) => {
    s.autoTrustOnce = true;
    s.handleHook({ hook_event_name: 'UserPromptSubmit' }); // any hook says so: SessionStart can be lost
    assert.equal(s.autoTrustOnce, false);
    await show(`❯ Yes, I trust this folder\n${recorded('2.1.341/permission')}`);
    s.handleHook({ hook_event_name: 'Stop' });
    for (const f of ['2.1.341/trust', '2.1.353/trust']) {
      await show(yes(recorded(f)));
      assert.ok(s.lastClass?.trust?.yesSelected, 'the screen does read as the question');
    }
    assert.equal(s.info.gate, 'trust');
    assert.throws(() => s.trustFolder(), /not asking to trust/);
    assert.deepEqual(keys, []);
  });
});

test('a new process is judged by its own screen, not by what the one before left, and has its own hook secret', { timeout: 10_000 }, async () => {
  await onStub({}, async ({ s, keys, show }) => {
    await show(yes(recorded('2.1.341/trust')));
    const before = s.secret, read = s.lastClass;
    s.pty = null; // as after a stop
    s.autoTrustOnce = true;
    s.start(true);
    assert.notEqual(s.secret, before);
    await show('starting', false);
    assert.notEqual(s.lastClass, read);
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual([keys, s.info.state, s.autoTrustOnce], [[], 'spawning', true]);
  });
});

test('a login or a usage check trusts the folder Fleet made for it, never a repository around it', { timeout: 10_000 }, async () => {
  for (const role of ['login', 'probe'] as const) {
    await onStub({ role }, async ({ keys, show }) => { await show(yes(recorded('2.1.341/trust'))); assert.deepEqual(keys, [ENTER], role); });
    await onStub({ role }, async ({ keys, show }) => { await show(yes(recorded('2.1.353/trust'))); assert.deepEqual(keys, [], role); });
  }
});

test('a session nobody answered for asks, and presses nothing', { timeout: 10_000 }, async () => {
  await onStub({}, async ({ s, keys, show }) => {
    await show(recorded('2.1.353/trust'));
    assert.deepEqual([s.info.state, s.info.gate, keys], ['gate', 'trust', []]);
  });
});
