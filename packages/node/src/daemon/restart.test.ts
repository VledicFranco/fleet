// A session started again (restart.ts) through the real Daemon with a stub PTY: a revive and a handoff start the
// supervisor with the `fleet` MCP server and API token the hub sends now, and with its own when the hub sends none, its
// browser kept; a running one is revived as it is; a handoff renews the session's record on trial with its new account,
// and a refused one, or a session not on trial, leaves the records as they were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccountInfo, NodeToHub } from '@fleet/protocol';
import type { PtyExit, PtyOptions, PtyProcess } from '@fleet/terminal';
import type { PersistedSession } from '../store/index.ts';
import { Daemon } from './daemon.ts';

interface StubPty extends PtyProcess { opts: PtyOptions; end(code?: number): void }

/** Pids past any real one: a stop looks its pid up on the real computer. Its exit reaches the session at once. */
function stubSpawner(spawned: StubPty[]) {
  let pid = 2 ** 24;
  return (opts: PtyOptions): PtyProcess => {
    const exits: Array<(e: PtyExit) => void> = [];
    let exit: PtyExit | null = null;
    const p: StubPty = {
      opts, pid: ++pid, get exit() { return exit; },
      write() {}, resize() {}, kill() { p.end(0); },
      onData: () => () => {}, onExit: (cb) => { exits.push(cb); return () => {}; },
      end(code = 0) { if (exit) return; exit = { exitCode: code }; for (const cb of exits) cb(exit); },
    };
    spawned.push(p);
    return p;
  };
}

function fixture() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-restart-')));
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const spawned: StubPty[] = [];
  const d = new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [work], claudeBin: process.execPath, maxSessions: 8, version: '0' }, stubSpawner(spawned));
  d.nodeId = 'node_t';
  d.accounts.refresh = async (id) => d.accounts.must(id); // `claude auth status` of a claude that is none
  d.accounts.load(['acc_1', 'acc_2'].map((id) => ({ id, nodeId: 'node_t', name: id, configDir: path.join(dir, id), status: 'ready', usage: null, adopted: false }) as AccountInfo));
  const sent: NodeToHub[] = [];
  (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => sent.push(m);
  /** The records of the sessions a release on trial resumed (the daemon fills it at a start on trial, cfg.onTrial). */
  const held = (d as unknown as { held: Map<string, PersistedSession> }).held;
  const kinds = () => sent.flatMap((m) => (m.t === 'event' ? [m.event.kind] : []));
  return { work, d, spawned, held, sent, kinds, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const argsAfter = (p: StubPty, flag: string) => p.opts.args.slice(p.opts.args.indexOf(flag) + 1);
/** The MCP config this start was given, read while it is this start's. */
const mcpOf = (p: StubPty) => JSON.parse(fs.readFileSync(argsAfter(p, '--mcp-config')[0], 'utf8')) as { mcpServers: Record<string, { env?: Record<string, string> }> };

test('a revive and a handoff start the supervisor with the fleet server and API token the hub sends now; without them its own stay, browser and all', async () => {
  const f = fixture();
  try {
    const lysica = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'supervisor', mcp: { hubUrl: 'http://hub-1', apiToken: 'tok-1' }, appendSystemPrompt: 'charter 1', browser: { profile: 'wa' } });
    assert.deepEqual(mcpOf(f.spawned[0]).mcpServers.fleet.env, { FLEET_HUB_URL: 'http://hub-1', FLEET_API_TOKEN: 'tok-1' });
    f.spawned[0].end(1);

    assert.equal((await f.d.revive({ sessionId: lysica.id, mcp: { hubUrl: 'http://hub-2', apiToken: 'tok-2' }, appendSystemPrompt: 'charter 2', model: 'opus' })).state, 'spawning');
    const revived = f.spawned[1];
    assert.deepEqual(mcpOf(revived).mcpServers.fleet.env, { FLEET_HUB_URL: 'http://hub-2', FLEET_API_TOKEN: 'tok-2' }, 'what the hub sends now');
    assert.ok(mcpOf(revived).mcpServers.playwright, 'its browser stays');
    assert.deepEqual(argsAfter(revived, '--allowedTools'), ['mcp__fleet', 'mcp__playwright']);
    assert.equal(argsAfter(revived, '--append-system-prompt')[0], 'charter 2');
    assert.equal(argsAfter(revived, '--model')[0], 'opus');
    assert.equal((await f.d.revive({ sessionId: lysica.id, mcp: { hubUrl: 'http://hub-3', apiToken: 'tok-3' } })).pid, revived.pid, 'a running one comes back as it is');
    assert.equal(f.spawned.length, 2, 'and nothing else is started');
    revived.end(1);

    const handed = await f.d.handoff({ sessionId: lysica.id, toAccountId: 'acc_2' });
    assert.deepEqual([handed.accountId, handed.previousAccounts], ['acc_2', ['acc_1']]);
    const moved = f.spawned[2];
    assert.deepEqual(mcpOf(moved).mcpServers.fleet.env, { FLEET_HUB_URL: 'http://hub-2', FLEET_API_TOKEN: 'tok-2' }, 'none sent: its own stays');
    assert.deepEqual(argsAfter(moved, '--allowedTools'), ['mcp__fleet', 'mcp__playwright']);
    assert.deepEqual(f.kinds().filter((k) => k === 'session.revived' || k === 'session.handoff'), ['session.revived', 'session.handoff']);
  } finally { f.cleanup(); }
});

test("a handoff renews the session's record on trial with its new account; a refused one, or a session not on trial, leaves the records as they were", async () => {
  const f = fixture();
  try {
    const a = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'a', appendSystemPrompt: 'charter 1' });
    const b = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'b' });
    const before: PersistedSession = { info: { ...a } };
    f.held.set(a.id, before);
    f.spawned[0].end(1);
    f.spawned[1].end(1);

    await assert.rejects(f.d.handoff({ sessionId: a.id, toAccountId: 'acc_1' }), /^Error: session already runs on that account$/);
    assert.equal(f.held.get(a.id), before, 'refused: as the trial found it');

    await f.d.handoff({ sessionId: a.id, toAccountId: 'acc_2', appendSystemPrompt: 'charter 2' });
    const renewed = f.held.get(a.id)!;
    assert.deepEqual([renewed.info.accountId, renewed.info.previousAccounts], ['acc_2', ['acc_1']], 'a rollback resumes it on its new account');
    assert.equal(renewed.extras?.appendSystemPrompt, 'charter 2', 'with what it runs with now');

    await f.d.handoff({ sessionId: b.id, toAccountId: 'acc_2' });
    assert.equal(f.held.has(b.id), false, 'a session not on trial gets no record');
    await assert.rejects(f.d.handoff({ sessionId: 'nobody', toAccountId: 'acc_2' }), /^Error: no session nobody$/);
    await assert.rejects(f.d.revive({ sessionId: 'nobody' }), /^Error: no session nobody$/);
  } finally { f.cleanup(); }
});
