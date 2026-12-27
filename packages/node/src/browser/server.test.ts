// A session's browser as it is started (ADR-010, ADR-040): which one a start has, the `playwright` server's command line
// for a profile, an isolated one and one that joins another's, and the profile folder: one per name, old ones adopted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { socketsDir } from './registry.ts';
import { adoptLegacyProfile, browserServer, joinPrompt, OUTPUT_MAX, playwrightServer, profileDir, sessionBrowser } from './server.ts';

const cmd = { node: '/bin/node', cli: '/pw/cli.js' };
const at = { sessionId: 's1', registry: '/d/sessions/s1/browser', output: '/d/sessions/s1/browser-out' };
/** Where each server writes what it names by itself: the session's own folder in the data dir, never its working folder. */
const OUT = ['--output-dir', '/d/sessions/s1/browser-out', '--output-max-size', String(OUTPUT_MAX), '--file-paths', 'absolute'];
/** An isolated browser: without a window, and never closed by its own server for want of a tool call (the node does that: idle.ts). */
const ISOLATED = ['--isolated', '--headless', '--idle-timeout', '0'];

test('W-1 AC-1: a worker and the supervisor have a browser of their own that nobody asked for, isolated and without a window; a login, a usage check and a reader never; one switch turns it off', () => {
  assert.deepEqual(sessionBrowser('worker', {}, true), { profile: null });
  assert.deepEqual(sessionBrowser('supervisor', {}, true), { profile: null });
  for (const role of ['login', 'probe'] as const) assert.equal(sessionBrowser(role, {}, true), null, role);
  assert.equal(sessionBrowser('probe', { browser: { profile: 'wa' } }, true), null, 'a reader has none, whatever was saved');
  assert.deepEqual(sessionBrowser('worker', { browser: { profile: 'wa' } }, true), { profile: 'wa' }, 'the one it was asked with stays');
  // FLEET_SESSION_BROWSER=off: none by itself, and one that was asked for stays.
  assert.equal(sessionBrowser('worker', {}, false), null);
  assert.equal(sessionBrowser('supervisor', {}, false), null);
  assert.deepEqual(sessionBrowser('worker', { browser: { profile: null } }, false), { profile: null });
  assert.deepEqual(playwrightServer(cmd, at), { command: '/bin/node', args: ['/pw/cli.js', ...ISOLATED, '--bind', 'fleet-s1', ...OUT], env: { PWTEST_SERVER_REGISTRY: '/d/sessions/s1/browser' } });
});

test('W-1 AC-2: the browser gives a page as text: no start asks for the vision tools, for pictures in answers, or for a picture in place of the page\'s structure', () => {
  const starts = [playwrightServer(cmd, at), playwrightServer(cmd, { ...at, profileDir: '/d/browser-profiles/wa', browser: 'firefox' }), playwrightServer(cmd, { ...at, join: 's0' })];
  for (const s of starts) {
    assert.ok(!s.args.some((a) => /^--(caps|vision|image-responses|snapshot-mode)\b/.test(a) || /vision/.test(a)), s.args.join(' '));
    assert.deepEqual(Object.keys(s.env), ['PWTEST_SERVER_REGISTRY'], 'and no variable of Playwright MCP\'s that would switch one on');
  }
});

test('the playwright server: a persistent profile with its window as before, isolated, and the browser FLEET_BROWSER names; each bound to its session', () => {
  assert.deepEqual(playwrightServer(cmd, { ...at, profileDir: '/d/browser-profiles/wa', browser: null }).args, ['/pw/cli.js', '--user-data-dir', '/d/browser-profiles/wa', '--bind', 'fleet-s1', ...OUT]);
  assert.deepEqual(playwrightServer(cmd, { ...at, profileDir: null }).args, ['/pw/cli.js', ...ISOLATED, '--bind', 'fleet-s1', ...OUT]);
  assert.deepEqual(playwrightServer(cmd, { ...at, browser: 'firefox' }).args, ['/pw/cli.js', ...ISOLATED, '--browser', 'firefox', '--bind', 'fleet-s1', ...OUT]);
});

test('ADR-040: no server writes into its session\'s working folder: each start names a folder of the session\'s own in the data dir, private and empty, with a limit, for a session that joins too; and only an isolated browser has its server\'s idle timer off', () => {
  for (const s of [playwrightServer(cmd, at), playwrightServer(cmd, { ...at, profileDir: '/d/browser-profiles/wa' }), playwrightServer(cmd, { ...at, join: 's0' })]) {
    assert.deepEqual(s.args.slice(-OUT.length), OUT, s.args.join(' '));
  }
  assert.ok(!playwrightServer(cmd, { ...at, profileDir: '/d/browser-profiles/wa' }).args.includes('--idle-timeout'), 'a profile\'s window is never closed for want of use, as before');
  assert.ok(!playwrightServer(cmd, { ...at, join: 's0' }).args.includes('--idle-timeout'), 'a joiner starts no browser');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-out-'));
  try {
    for (const [id, b] of [['s1', { profile: null }], ['joiner', { profile: null, join: 's1' }]] as const) {
      const out = path.join(dir, 'sessions', id, 'browser-out');
      const args = browserServer(dir, id, b, null).args;
      assert.equal(args[args.indexOf('--output-dir') + 1], out);
      if (process.platform !== 'win32') assert.equal(fs.statSync(out).mode & 0o777, 0o700);
      fs.writeFileSync(path.join(out, 'page-1.yml'), '- text: what a page behind a login said');
      browserServer(dir, id, b, null);
      assert.deepEqual(fs.readdirSync(out), [], 'what the last start wrote is gone');
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('ADR-040 §6: a session that joins another\'s browser starts none: its server looks that one up by its name, in a folder of the joiner\'s own and never in that session\'s, and its charter says whose it is and what to do while it is not open', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-join-'));
  try {
    const e = browserServer(dir, 'joiner', { profile: null, join: 'host-1' }, 'msedge');
    assert.deepEqual(e.args.slice(1, 3), ['--endpoint', 'fleet-host-1']);
    const own = path.join(dir, 'sessions', 'joiner', 'browser'), sockets = socketsDir(dir);
    assert.deepEqual(e.env, { PWTEST_SERVER_REGISTRY: own, ...(sockets ? { PWTEST_SOCKETS_DIR: sockets } : {}) });
    assert.deepEqual(fs.readdirSync(own), [], 'its own folder, empty while that browser is not open');
    assert.equal(fs.existsSync(path.join(dir, 'sessions', 'host-1')), false, 'the host\'s folder is the host\'s: nothing is made or read there for a start');
    if (process.platform !== 'win32') assert.equal(fs.statSync(own).mode & 0o777, 0o700);
    fs.writeFileSync(path.join(own, 'left'), '{}');
    browserServer(dir, 'joiner', { profile: null, join: 'host-1' }, null);
    assert.deepEqual(fs.readdirSync(own), [], 'and made anew at each start');
    assert.throws(() => browserServer(dir, 'joiner', { profile: null, join: '../../x' }, null), /not a session id/);
    const said = joinPrompt({ id: 'host-1', name: 'mail' });
    assert.match(said, /no browser of its own/);
    assert.match(said, /«mail» \(host-1\)/);
    assert.match(said, /connect ENOENT fleet-host-1/);
    assert.match(said, /call the tool again/);
    // The truth about when it closes: not «only while that session has opened a page», and not under a helper's work or the owner's hand.
    assert.match(said, /stays open as long as any session calls a browser tool in it or the owner watches or holds it: after an hour of neither, Fleet closes it/);
    assert.doesNotMatch(said, /does not run/);
    // A helper started again after its host ended or was removed (a handoff, a revive) is told that it has no browser now.
    assert.match(joinPrompt({ id: 'host-1', runs: false }), /that session does not run \(it ended, or was removed from this computer\): until it runs again and opens a page there is no browser here/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the folder a session\'s browser is found in is its own, private, and empty at each start', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-registry-'));
  try {
    const reg = path.join(dir, 'sessions', 's1', 'browser');
    const env = browserServer(dir, 's1', { profile: null }, null).env;
    assert.equal(env.PWTEST_SERVER_REGISTRY, reg);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(reg).mode & 0o777, 0o700);
      // Its socket file lies in the node's own folder, private too: never under a name anyone can guess in a shared temp folder.
      assert.equal(env.PWTEST_SOCKETS_DIR, path.join(dir, 'pw'));
      assert.equal(fs.statSync(env.PWTEST_SOCKETS_DIR).mode & 0o777, 0o700);
    } else assert.equal(env.PWTEST_SOCKETS_DIR, undefined, 'Windows: a named pipe of the node\'s user');
    fs.writeFileSync(path.join(reg, 'browser@left'), '{}');
    browserServer(dir, 's1', { profile: null }, null);
    assert.deepEqual(fs.readdirSync(reg), [], 'what a browser that was killed left behind is gone');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a profile name and its folder are one: Work and work are browser-profiles/work, and a name is never a path', () => {
  assert.equal(profileDir('/d', 'Work'), path.join('/d', 'browser-profiles', 'work'));
  assert.equal(profileDir('/d', 'work'), profileDir('/d', 'WORK'));
  assert.throws(() => profileDir('/d', '../x'), /not a browser profile name/);
});

test('a profile folder made under its name before folders were keyed moves to its key, logins and all; an existing key wins', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-legacy-profile-'));
  try {
    const legacy = path.join(dir, 'browser-profiles', 'Work');
    fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(path.join(legacy, 'Cookies'), 'signed-in');
    browserServer(dir, 's1', { profile: 'Work' }, null);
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
    browserServer(dir, 's1', { profile: 'work' }, null);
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
    assert.throws(() => browserServer(dir, 's1', { profile: 'Work' }, null), (e: Error) => /^browser profile work: its folder under browser-profiles is not a folder/.test(e.message) && !e.message.includes(dir));
    fs.rmSync(path.join(root, 'work'), { recursive: true, force: true });
    fs.writeFileSync(path.join(root, 'mail'), 'not a folder');
    assert.throws(() => browserServer(dir, 's1', { profile: 'mail' }, null), /browser profile mail: its folder under browser-profiles is not a folder/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
