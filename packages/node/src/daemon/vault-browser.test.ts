// A session's vault grant and browser (ADR-010) through the real Daemon with a stub PTY: the grant reaches that
// session's environment alone and its prompt by name, never its SessionInfo or an event; the browser's `playwright`
// server is in its MCP config (a worker's only server); both survive a revive with a new charter and a node restart's
// resume (state.json); one live session per profile; forgetting a session keeps its profile folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NodeToHub, SpawnParams } from '@fleet/protocol';
import type { PtyExit, PtyOptions, PtyProcess } from '@fleet/terminal';
import { ManagedSession, type SessionHost } from '../session/index.ts';
import { loadState, saveState } from '../store/index.ts';
import { Daemon } from './daemon.ts';
import { currentExtras } from './extras.ts';
import { resolveLaunch } from './launch.ts';
import { adoptLegacyProfile, browserServer, playwrightCli, profileDir } from './browser.ts';
import { savedSessions } from './saved.ts';

const TOKEN = 'vault-token-that-must-not-leak';
const vault = { token: TOKEN, names: ['GITHUB_TOKEN', 'gmail.work'] };

interface StubPty extends PtyProcess { opts: PtyOptions; end(code?: number): void }

function stubSpawner(spawned: StubPty[]) {
  let pid = 4000;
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
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-vault-browser-')));
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const claude = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
  fs.writeFileSync(claude, '', { mode: 0o755 });
  const spawned: StubPty[] = [];
  const dataDir = path.join(dir, 'data');
  const d = new Daemon({ name: 't', dataDir, hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [work], claudeBin: claude, maxSessions: 8, version: '0', browser: 'msedge' }, stubSpawner(spawned));
  d.nodeId = 'node_t';
  d.accounts.refresh = async (id) => d.accounts.must(id); // `claude auth status` of a claude that is none
  d.accounts.load([
    { id: 'acc_1', nodeId: 'node_t', name: 'main', configDir: path.join(dir, 'acc'), status: 'ready', usage: null, adopted: false },
    { id: 'acc_2', nodeId: 'node_t', name: 'second', configDir: path.join(dir, 'acc2'), status: 'ready', usage: null, adopted: false },
  ]);
  const sent: NodeToHub[] = [];
  (d as unknown as { send: (m: NodeToHub) => void }).send = (m) => sent.push(m);
  return { dir, work, dataDir, d, spawned, sent, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const argAfter = (args: string[], flag: string) => args[args.indexOf(flag) + 1];
const mcpOf = (p: StubPty) => JSON.parse(fs.readFileSync(argAfter(p.opts.args, '--mcp-config'), 'utf8')) as { mcpServers: Record<string, { command: string; args: string[] }> };
const tick = () => new Promise((r) => setTimeout(r, 80));

test('a vault grant goes into that session\'s environment alone and its prompt by name; never SessionInfo or an event', async () => {
  const f = fixture();
  try {
    const base: SpawnParams = { accountId: 'acc_1', cwd: f.work, role: 'worker' };
    const granted = await f.d.spawn({ ...base, name: 'granted', vault, appendSystemPrompt: 'be brief' });
    const plain = await f.d.spawn({ ...base, name: 'plain' });
    const [g, p] = f.spawned;
    assert.equal(g.opts.env.FLEET_VAULT_URL, 'http://127.0.0.1:1/api/vault/session', 'built from the hub address this node reaches');
    assert.equal(g.opts.env.FLEET_VAULT_TOKEN, TOKEN);
    assert.equal(p.opts.env.FLEET_VAULT_URL, undefined, 'another session gets nothing');
    assert.equal(p.opts.env.FLEET_VAULT_TOKEN, undefined);
    const prompt = argAfter(g.opts.args, '--append-system-prompt');
    assert.ok(prompt.startsWith('be brief\n\n'), 'the charter comes first, the vault paragraph after it');
    assert.match(prompt, /GITHUB_TOKEN, gmail\.work/);
    assert.ok(prompt.includes('NAME_VALUE=$(printf "Authorization: Bearer %s" "$FLEET_VAULT_TOKEN" | curl -sf -H @- "$FLEET_VAULT_URL/<name>?raw") && <the command>'));
    assert.match(prompt, /Never echo, print or log a secret's value/);
    assert.equal(p.opts.args.includes('--append-system-prompt'), false);
    assert.ok(!g.opts.args.join(' ').includes(TOKEN), 'the token is never on the command line (ps shows it)');
    assert.deepEqual(granted.secrets, ['GITHUB_TOKEN', 'gmail.work']);
    assert.equal(plain.secrets, undefined);
    await tick();
    for (const s of f.d.sessions.values()) assert.ok(!JSON.stringify(s.info).includes(TOKEN));
    assert.ok(f.sent.length > 0);
    assert.ok(!JSON.stringify(f.sent).includes(TOKEN), 'no event or session update carries the token');
  } finally { f.cleanup(); }
});

test('a browser: playwright in the MCP config (a worker\'s only server), its profile made, mcp__playwright allowed; one live session per profile', async () => {
  const f = fixture();
  try {
    const info = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', browser: { profile: 'whatsapp' } });
    assert.deepEqual(info.browser, { profile: 'whatsapp' });
    const [w] = f.spawned;
    const servers = mcpOf(w).mcpServers;
    assert.deepEqual(Object.keys(servers), ['playwright']);
    const profile = path.join(f.dataDir, 'browser-profiles', 'whatsapp');
    assert.deepEqual(servers.playwright, { command: process.execPath, args: [playwrightCli(), '--user-data-dir', profile, '--browser', 'msedge'] });
    assert.ok(fs.statSync(profile).isDirectory());
    if (process.platform !== 'win32') assert.equal(fs.statSync(profile).mode & 0o777, 0o700);
    assert.deepEqual(w.opts.args.slice(w.opts.args.indexOf('--allowedTools') + 1), ['mcp__playwright']);
    await assert.rejects(f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', browser: { profile: 'whatsapp' } }), /browser profile whatsapp is in use by session/);
    await assert.rejects(f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', browser: { profile: 'WhatsApp' } }), /in use/, 'the same folder on Windows and macOS');
    const iso = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', browser: { profile: null } });
    assert.deepEqual(iso.browser, { profile: null });
    assert.deepEqual(mcpOf(f.spawned[1]).mcpServers.playwright.args.slice(1), ['--isolated', '--browser', 'msedge']);
    // Stopped, it can be forgotten: its session folder goes, its profile stays.
    w.end(0);
    await tick();
    const sessionDir = path.join(f.dataDir, 'sessions', info.id);
    assert.ok(fs.existsSync(sessionDir));
    f.d.forget(info.id);
    assert.equal(fs.existsSync(sessionDir), false);
    assert.ok(fs.statSync(profile).isDirectory(), 'a profile outlives its sessions');
  } finally { f.cleanup(); }
});

test('of two sessions started at once on one profile, or for the node\'s last place, one starts', async () => {
  const f = fixture();
  try {
    const started = async (one: Partial<SpawnParams>) => (await Promise.allSettled([1, 2].map(() => f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', ...one })))).map((r) => r.status);
    assert.deepEqual((await started({ browser: { profile: 'gmail' } })).sort(), ['fulfilled', 'rejected']);
    for (let n = f.spawned.length; n < 7; n++) await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker' });
    assert.deepEqual((await started({})).sort(), ['fulfilled', 'rejected'], 'maxSessions is 8');
    assert.equal(f.spawned.length, 8);
  } finally { f.cleanup(); }
});

test('a profile name and its folder are one: Work and work open browser-profiles/work, as the hub keeps one record', async () => {
  assert.equal(profileDir('/d', 'Work'), path.join('/d', 'browser-profiles', 'work'));
  assert.equal(profileDir('/d', 'work'), profileDir('/d', 'WORK'));
  assert.throws(() => profileDir('/d', '../x'), /not a browser profile name/);
  const f = fixture();
  try {
    await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', browser: { profile: 'Work' } });
    const dir = path.join(f.dataDir, 'browser-profiles', 'work');
    assert.deepEqual(mcpOf(f.spawned[0]).mcpServers.playwright.args.slice(1, 3), ['--user-data-dir', dir]);
    assert.deepEqual(fs.readdirSync(path.join(f.dataDir, 'browser-profiles')), ['work'], 'one folder, named by its key');
  } finally { f.cleanup(); }
});

test('a profile folder made under its name before folders were keyed moves to its key, logins and all; an existing key wins', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-legacy-profile-'));
  try {
    const legacy = path.join(dir, 'browser-profiles', 'Work');
    fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(path.join(legacy, 'Cookies'), 'signed-in');
    browserServer(dir, { profile: 'Work' }, null);
    assert.equal(fs.readFileSync(path.join(dir, 'browser-profiles', 'work', 'Cookies'), 'utf8'), 'signed-in', 'the logins came along');
    // One folder (on a case-insensitive system it keeps the case it had: it is the same folder).
    assert.deepEqual(fs.readdirSync(path.join(dir, 'browser-profiles')).map((n) => n.toLowerCase()), ['work']);
    // A second legacy folder whose key exists already stays where it is (on a case-insensitive system the two are one).
    const other = path.join(dir, 'browser-profiles', 'WORK');
    const logged: string[] = [];
    adoptLegacyProfile(dir, 'Work', (m) => logged.push(m));
    assert.equal(logged.length, 0, 'the key\'s own folder, whatever case it keeps, is never named as left behind');
    if (!fs.existsSync(other)) {
      fs.mkdirSync(other);
      adoptLegacyProfile(dir, 'WORK', (m) => logged.push(m));
      assert.ok(fs.existsSync(other), "never overwrites the key's folder");
      assert.equal(logged.length, 1, 'the folder left behind is named in the node log');
      assert.match(logged[0], /^browser profile work: the folder WORK is the same name in another case and is not used/);
      assert.ok(!logged[0].includes(dir), 'names only, no paths');
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an old profile folder moves to its key whatever case the spawn asks with; with several candidates none moves and each is named', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-legacy-case-'));
  try {
    const root = path.join(dir, 'browser-profiles');
    fs.mkdirSync(path.join(root, 'Work'), { recursive: true });
    if (fs.existsSync(path.join(root, 'work'))) { t.skip('a case-insensitive file system: Work and work are one folder'); return; }
    fs.writeFileSync(path.join(root, 'Work', 'Cookies'), 'signed-in');
    browserServer(dir, { profile: 'work' }, null);
    assert.equal(fs.readFileSync(path.join(root, 'work', 'Cookies'), 'utf8'), 'signed-in', 'asked as work, the logins of Work came along');
    assert.deepEqual(fs.readdirSync(root), ['work']);
    fs.mkdirSync(path.join(root, 'Mail'));
    fs.mkdirSync(path.join(root, 'MAIL'));
    const logged: string[] = [];
    adoptLegacyProfile(dir, 'mail', (m) => logged.push(m));
    assert.equal(fs.existsSync(path.join(root, 'mail')), false, 'two candidates: which holds the logins is the owner\'s call');
    assert.deepEqual(logged.map((m) => m.split(' is ')[0]).sort(), ['browser profile mail: the folder MAIL', 'browser profile mail: the folder Mail']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("something at a profile's key that is no folder (a link to nothing, a file) is refused by name, never moved onto or replaced", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-profile-link-'));
  try {
    const root = path.join(dir, 'browser-profiles');
    const gone = path.join(dir, 'gone');
    fs.mkdirSync(gone);
    fs.mkdirSync(root);
    // A junction on Windows needs no privilege; a symlink elsewhere. Its target removed: a link to nothing.
    fs.symlinkSync(gone, path.join(root, 'work'), process.platform === 'win32' ? 'junction' : 'dir');
    fs.rmdirSync(gone);
    const logged: string[] = [];
    adoptLegacyProfile(dir, 'Work', (m) => logged.push(m));
    assert.ok(fs.lstatSync(path.join(root, 'work')).isSymbolicLink(), 'the link is left as it is');
    assert.throws(() => browserServer(dir, { profile: 'Work' }, null), (e: Error) => /^browser profile work: its folder under browser-profiles is not a folder/.test(e.message) && !e.message.includes(dir));
    fs.rmSync(path.join(root, 'work'), { recursive: true, force: true });
    fs.writeFileSync(path.join(root, 'mail'), 'not a folder');
    assert.throws(() => browserServer(dir, { profile: 'mail' }, null), /browser profile mail: its folder under browser-profiles is not a folder/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a revive with a new charter keeps the browser and the grant', async () => {
  const f = fixture();
  try {
    const info = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', browser: { profile: 'gmail' }, vault, appendSystemPrompt: 'old' });
    f.spawned[0].end(1);
    await tick();
    await f.d.revive({ sessionId: info.id, appendSystemPrompt: 'new charter' });
    const r = f.spawned[1];
    assert.equal(r.opts.env.FLEET_VAULT_TOKEN, TOKEN);
    assert.ok(argAfter(r.opts.args, '--append-system-prompt').startsWith('new charter\n\nVault secrets granted'));
    assert.ok(mcpOf(r).mcpServers.playwright.args.includes(path.join(f.dataDir, 'browser-profiles', 'gmail')));
  } finally { f.cleanup(); }
});

test("the hub's spawn id stays in the session's SessionInfo: on a handoff, and through state.json for a node restart", async () => {
  const f = fixture();
  try {
    const info = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', browser: { profile: 'gmail' }, spawnId: 'sp-7' });
    assert.equal(info.spawnId, 'sp-7');
    assert.equal((await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker' })).spawnId, undefined, 'none sent, none kept');
    f.spawned[0].end(1);
    await tick();
    assert.equal((await f.d.handoff({ sessionId: info.id, toAccountId: 'acc_2' })).spawnId, 'sp-7');
    const file = path.join(f.dir, 'state.json');
    saveState(file, { nodeId: 'n', accounts: [], sessions: savedSessions([{ id: info.id, info: { ...info }, killRequested: false }], new Map(), new Map()) });
    assert.equal(loadState(file).sessions[0].info.spawnId, 'sp-7');
  } finally { f.cleanup(); }
});

test('a handoff never restarts a session onto a profile another live session holds', async () => {
  const f = fixture();
  try {
    const a = await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'a', browser: { profile: 'wa' } });
    f.spawned[0].end(1);
    await tick();
    await f.d.spawn({ accountId: 'acc_1', cwd: f.work, role: 'worker', name: 'b', browser: { profile: 'wa' } });
    await assert.rejects(f.d.handoff({ sessionId: a.id, toAccountId: 'acc_2' }), /browser profile wa is in use by session b/);
    assert.equal(f.spawned.length, 2, 'a was not started again');
    await assert.rejects(f.d.revive({ sessionId: a.id }), /browser profile wa is in use by session b/);
  } finally { f.cleanup(); }
});

test('the grant and the browser survive a node restart: state.json keeps them, the resumed start gets them back', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-vault-resume-')));
  try {
    const info = { id: 's1', nodeId: 'n', accountId: 'a', name: 'w', cwd: dir, role: 'worker', state: 'busy', createdAt: '', updatedAt: '', cols: 80, rows: 24, autoRotate: false, grant: 'observe', browser: { profile: 'whatsapp' }, secrets: vault.names } as const;
    const extras = { appendSystemPrompt: 'charter', browser: { profile: 'whatsapp' }, vault };
    const file = path.join(dir, 'state.json');
    saveState(file, { nodeId: 'n', accounts: [], sessions: savedSessions([{ id: 's1', info, killRequested: false }], new Map(), new Map([['s1', extras]])) });
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'state.json holds tokens: the node user only');
    const ps = loadState(file).sessions[0];
    const back = currentExtras(ps.extras);
    assert.deepEqual(back, extras);
    const spawned: PtyOptions[] = [];
    const claude = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
    fs.writeFileSync(claude, '', { mode: 0o755 });
    const host: SessionHost = {
      claudeBin: claude, dataDir: dir, hookBaseUrl: () => 'http://127.0.0.1:1', spawner: (o) => { spawned.push(o); throw new Error('stub'); },
      configDirFor: () => path.join(dir, 'acc'), chainStatuslineFor: () => null, loginFor: () => ({ account: 'main', email: null }),
      changed: () => {}, event: () => {}, hubReadsWhole: () => false, usage: () => {}, limit: () => {}, exited: () => {}, again: () => false,
      launch: (x) => resolveLaunch(x, (b) => browserServer(dir, b, null)),
    };
    assert.throws(() => new ManagedSession(host, { ...ps.info }, back).start(true), /stub/);
    assert.equal(spawned[0].env.FLEET_VAULT_TOKEN, TOKEN);
    const mcp = JSON.parse(fs.readFileSync(argAfter(spawned[0].args, '--mcp-config'), 'utf8'));
    assert.deepEqual(mcp.mcpServers.playwright.args, [playwrightCli(), '--user-data-dir', path.join(dir, 'browser-profiles', 'whatsapp')]);
    assert.ok(argAfter(spawned[0].args, '--append-system-prompt').includes('GITHUB_TOKEN'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
