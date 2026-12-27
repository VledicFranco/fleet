// Every session's browser through the real Daemon with a stub PTY (W-1, W-2, ADR-040): a worker and the supervisor get
// one nobody asked for, never saved, bound to their name, with the hook that waits while the owner holds it; a session
// from before gains one at its next start; one switch turns it off; and a session that joins another's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PtyExit, PtyOptions, PtyProcess } from '@fleet/terminal';
import { HOLD_HOOK_TIMEOUT_S } from '../browser/index.ts';
import { Daemon } from './daemon.ts';
import type { DaemonConfig } from './config.ts';
import { dispatchRpc } from './rpc.ts';

interface StubPty extends PtyProcess { opts: PtyOptions; end(code?: number): void }

function fixture(more: Partial<DaemonConfig> = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-session-browser-')));
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const claude = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
  fs.writeFileSync(claude, '', { mode: 0o755 });
  const spawned: StubPty[] = [];
  let pid = 5000;
  const cfg: DaemonConfig = { name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [work], claudeBin: claude, maxSessions: 8, version: '0', ...more };
  const d = new Daemon(cfg, (opts: PtyOptions): PtyProcess => {
    const exits: Array<(e: PtyExit) => void> = [];
    let exit: PtyExit | null = null;
    const p: StubPty = {
      opts, pid: ++pid, get exit() { return exit; }, write() {}, resize() {}, kill() { p.end(0); },
      onData: () => () => {}, onExit: (cb) => { exits.push(cb); return () => {}; },
      end(code = 0) { if (exit) return; exit = { exitCode: code }; for (const cb of exits) cb(exit); },
    };
    spawned.push(p);
    return p;
  });
  d.nodeId = 'node_t';
  d.accounts.refresh = async (id) => d.accounts.must(id);
  d.accounts.load([{ id: 'acc_1', nodeId: 'node_t', name: 'main', configDir: path.join(dir, 'acc'), status: 'ready', usage: null, adopted: false }]);
  (d as unknown as { send: () => void }).send = () => {};
  return { work, cfg, d, spawned, cleanup: () => { d.browsers.stop(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

const argAfter = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
const json = (p: StubPty, flag: string) => JSON.parse(fs.readFileSync(argAfter(p.opts.args, flag), 'utf8'));
const browserOf = (p: StubPty): { args: string[]; env: Record<string, string> } | undefined => (p.opts.args.includes('--mcp-config') ? json(p, '--mcp-config').mcpServers.playwright : undefined);
const extrasOf = (d: Daemon, id: string) => (d as unknown as { extras: Map<string, { browser?: unknown }> }).extras.get(id);

test('W-1 AC-1: a worker started without a word about a browser has one of its own: isolated, without a window, bound to its name, never saved with it, and not allowed ahead: its first use is asked as the session\'s permission mode says, while one asked for is allowed as before; a usage check has none', async () => {
  const f = fixture({ browser: 'msedge' });
  try {
    const info = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker' });
    assert.deepEqual(info.browser, { profile: null }, 'the session says it has one');
    const pw = browserOf(f.spawned[0])!;
    assert.deepEqual(pw.args.slice(1), ['--isolated', '--headless', '--browser', 'msedge', '--bind', `fleet-${info.id}`]);
    const registry = path.join(f.cfg.dataDir, 'sessions', info.id, 'browser');
    assert.deepEqual(pw.env, { PWTEST_SERVER_REGISTRY: registry, ...(process.platform === 'win32' ? {} : { PWTEST_SOCKETS_DIR: path.join(f.cfg.dataDir, 'pw') }) });
    assert.ok(fs.statSync(registry).isDirectory());
    if (process.platform !== 'win32') assert.equal(fs.statSync(registry).mode & 0o777, 0o700);
    assert.ok(!f.spawned[0].opts.args.includes('--allowedTools') && !f.spawned[0].opts.args.some((a) => a.includes('mcp__playwright')), 'no tool of a browser nobody asked for is allowed ahead of the session\'s own permission mode');
    assert.equal(extrasOf(f.d, info.id), undefined, 'nothing is saved: the switch decides again at each start');
    // The hook that waits while the owner holds the browser: the browser's tools alone, at an address of its own, with a limit past its wait.
    const pre = json(f.spawned[0], '--settings').hooks.PreToolUse as Array<{ matcher?: string; hooks: Array<{ url: string; timeout: number }> }>;
    assert.equal(pre.length, 2);
    assert.equal(pre[0].matcher, undefined);
    assert.equal(pre[1].matcher, '^mcp__playwright__.*');
    assert.match(pre[1].hooks[0].url, new RegExp(`^http://127\\.0\\.0\\.1:\\d+/hold/${info.id}$`));
    assert.equal(pre[1].hooks[0].timeout, HOLD_HOOK_TIMEOUT_S);
    const probe = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'probe' });
    assert.equal(probe.browser ?? null, null);
    assert.equal(browserOf(f.spawned[1]), undefined);
    assert.equal((json(f.spawned[1], '--settings').hooks.PreToolUse as unknown[]).length, 1, 'no browser, no hook that waits for one');
  } finally { f.cleanup(); }
});

test('W-1 AC-1: FLEET_SESSION_BROWSER=off: no browser by itself, one that is asked for still; a session from before gains one at its next start once it is on', async () => {
  const f = fixture({ noSessionBrowser: true });
  try {
    const plain = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker' });
    assert.equal(plain.browser ?? null, null);
    assert.equal(browserOf(f.spawned[0]), undefined);
    const asked = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', browser: { profile: null } });
    assert.deepEqual(asked.browser, { profile: null });
    assert.deepEqual(browserOf(f.spawned[1])!.args.slice(1), ['--isolated', '--headless', '--bind', `fleet-${asked.id}`]);
    assert.deepEqual(argAfter(f.spawned[1].opts.args, '--allowedTools'), 'mcp__playwright', 'one that was asked for is allowed ahead, as before');
    // The same session, started again by a node that gives every session a browser.
    f.cfg.noSessionBrowser = false;
    f.spawned[0].end(0);
    const back = await f.d.revive({ sessionId: plain.id });
    assert.deepEqual(back.browser, { profile: null });
    assert.deepEqual(browserOf(f.spawned[2])!.args.slice(1), ['--isolated', '--headless', '--bind', `fleet-${plain.id}`]);
    assert.ok(!f.spawned[2].opts.args.includes('--allowedTools'), 'the one it gained by itself is asked for at its first use');
  } finally { f.cleanup(); }
});

test('ADR-040 §6: a session asked to work in another\'s browser starts none and reports that one\'s profile, which it does not hold; one that cannot be joined refuses the start in plain words', async () => {
  const f = fixture();
  try {
    const host = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'host', browser: { profile: 'mail' } });
    const guest = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'guest', browser: { profile: null, join: host.id } });
    assert.deepEqual(guest.browser, { profile: 'mail', join: host.id });
    const pw = browserOf(f.spawned[1])!;
    assert.deepEqual(pw.args.slice(1), ['--endpoint', `fleet-${host.id}`]);
    assert.deepEqual(pw.env, { PWTEST_SERVER_REGISTRY: path.join(f.cfg.dataDir, 'sessions', guest.id, 'browser'), ...(process.platform === 'win32' ? {} : { PWTEST_SOCKETS_DIR: path.join(f.cfg.dataDir, 'pw') }) }, 'a folder of its own, which the node writes: never the host\'s');
    assert.deepEqual(argAfter(f.spawned[1].opts.args, '--allowedTools'), 'mcp__playwright', 'a browser it was started into by request is allowed ahead');
    assert.match(argAfter(f.spawned[1].opts.args, '--append-system-prompt'), /no browser of its own: its browser tools work in the browser of the session «host»/);
    assert.deepEqual(extrasOf(f.d, guest.id)?.browser, { profile: null, join: host.id }, 'saved as asked: the next start joins again');
    await assert.rejects(f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', browser: { profile: null, join: 'nobody' } }), /^Error: no session nobody is on this computer/);
    await assert.rejects(f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', browser: { profile: null, join: guest.id } }), /works in another session's browser itself/);
    // One live session per profile, as before: the host holds it, the guest does not.
    await assert.rejects(f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', browser: { profile: 'mail' } }), /browser profile mail is in use by session host/);
    f.spawned[1].end(0);
    assert.deepEqual((await f.d.revive({ sessionId: guest.id })).browser, { profile: 'mail', join: host.id }, 'a guest starts again beside the host that holds the profile');
    f.spawned[0].end(0);
    await assert.rejects(f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', browser: { profile: null, join: host.id } }), /session host is not running/);
    // A guest whose host is gone is not started again into a browser that is not there: the refusal says which session to start first.
    f.spawned[2].end(0);
    await assert.rejects(f.d.revive({ sessionId: guest.id }), /session host is not running, and its browser ended with it: start it again first/);
    const next = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'next', browser: { profile: 'mail' } });
    assert.deepEqual(next.browser, { profile: 'mail' }, 'the profile is free once its host ended, a guest still running or not');
  } finally { f.cleanup(); }
});

test('the hub\'s calls browser.hold and browser.look reach the session\'s browser; one for a session that is not there is an error, and no browser open is said', async () => {
  const f = fixture();
  try {
    const info = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker' });
    assert.deepEqual(await dispatchRpc(f.d, 'browser.look', { sessionId: info.id }), { open: false });
    assert.deepEqual(await dispatchRpc(f.d, 'browser.hold', { sessionId: info.id, on: false }), { held: false });
    await assert.rejects(dispatchRpc(f.d, 'browser.hold', { sessionId: info.id, on: true }), /no browser open now/);
    await assert.rejects(dispatchRpc(f.d, 'browser.look', { sessionId: 'nobody' }), /no session nobody/);
    await assert.rejects(dispatchRpc(f.d, 'browser.hold', { sessionId: info.id }), /on/, 'a hold says whether it is taken or handed back');
  } finally { f.cleanup(); }
});
