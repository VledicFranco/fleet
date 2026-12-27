// Where a session's running browser is found: the file `@playwright/mcp` writes, read without trusting it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bindName, findBrowser, localEndpoint, privateDir, registryDir, socketsDir } from './registry.ts';

test('only a pipe or a socket of this computer is a browser\'s address: never one on a network', () => {
  const S = '/d/pw';
  assert.ok(localEndpoint('\\\\.\\pipe\\pw-1a2b-browser-abc', null, 'win32'));
  assert.ok(localEndpoint('/d/pw/browser/browser-abc.sock', S, 'linux'));
  // A socket anywhere but in the node's own folder for them is not taken: in /tmp another user could have made it.
  for (const no of ['/tmp/pw-1a2b/browser/browser-abc.sock', '/d/pw/browser-abc.sock', '/d/pw/browser/x/abc.sock', '/d/pw/browser/../browser/abc.sock', '/d/pw/browser/.sock', '/d/pw/other/abc.sock', '/d/pwx/browser/abc.sock']) assert.equal(localEndpoint(no, S, 'linux'), false, no);
  assert.equal(localEndpoint('/d/pw/browser/abc.sock', null, 'linux'), false, 'no folder of the node\'s: none');
  for (const no of ['ws://203.0.113.5:9222/x', 'wss://evil.example.com/', 'http://127.0.0.1:1/', '\\\\server\\share\\pipe', '\\\\.\\pipe\\a\\b', 'relative.sock', '/tmp/x', '', null, 7, { endpoint: 'x' }]) {
    assert.equal(localEndpoint(no, null, 'win32'), false, `win32 ${JSON.stringify(no)}`);
    assert.equal(localEndpoint(no, S, 'linux'), false, `linux ${JSON.stringify(no)}`);
  }
  assert.equal(localEndpoint('/d/pw/browser/x.sock', S, 'win32'), false);
  assert.equal(localEndpoint('\\\\.\\pipe\\x', S, 'linux'), false);
});

test('the sessions\' browsers put their socket files in a folder of the node\'s own, private to its user: under the data dir, or, where that is too long for a socket\'s path, under a short name of its own in the temp folder', () => {
  assert.equal(socketsDir('C:\\data', 'win32'), null, 'Windows: a named pipe, no folder');
  assert.equal(socketsDir('/home/someone/.fleet', 'linux', '/tmp'), '/home/someone/.fleet/pw');
  const long = `/home/someone/${'d'.repeat(80)}`;
  const short = socketsDir(long, 'linux', '/tmp')!;
  assert.match(short, /^\/tmp\/fleet-pw-[0-9a-f]{8}$/);
  assert.equal(socketsDir(long, 'linux', '/tmp'), short, 'the same one at every start: a node that starts again finds its browsers');
  assert.notEqual(socketsDir(`${long}2`, 'linux', '/tmp'), short);
  // The longest name Playwright gives a socket there still fits in what a socket's path may be (103 bytes).
  for (const d of ['/home/someone/.fleet', `/${'d'.repeat(70)}`, `/${'d'.repeat(71)}`, long]) assert.ok(Buffer.byteLength(`${socketsDir(d, 'linux', '/tmp')}/browser/${'0'.repeat(16)}.sock`) <= 103, d);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-sockets-'));
  try {
    const made = privateDir(path.join(dir, 'pw'));
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(made).mode & 0o777, 0o700);
      fs.chmodSync(made, 0o755);
      privateDir(made);
      assert.equal(fs.statSync(made).mode & 0o777, 0o700, 'one that was there is made private again');
    }
    fs.writeFileSync(path.join(dir, 'file'), '');
    assert.throws(() => privateDir(path.join(dir, 'file')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a registry folder is read without waiting on it: only a plain file counts, never a pipe, a link or a folder, and none past 64 kB', { skip: process.platform === 'win32' ? 'no named pipe as a file, and a link needs a privilege, on Windows: the plain-file rule is held in the test above and in a container' : false }, async () => {
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-fifo-'));
  try {
    const sockets = socketsDir(dir)!;
    const reg = registryDir(dir, 's1');
    fs.mkdirSync(reg, { recursive: true });
    const good = JSON.stringify({ title: bindName('s1'), endpoint: path.posix.join(sockets, 'browser', 'x.sock') });
    execFileSync('mkfifo', [path.join(reg, 'a-pipe')]);
    fs.writeFileSync(path.join(dir, 'elsewhere'), good);
    fs.symlinkSync(path.join(dir, 'elsewhere'), path.join(reg, 'b-link'));
    fs.mkdirSync(path.join(reg, 'c-folder'));
    fs.writeFileSync(path.join(reg, 'd-large'), `${good.slice(0, -1)}, "pad": "${'x'.repeat(70_000)}"}`);
    // A pipe nobody writes to would hold a reader for good: this returns.
    assert.equal(findBrowser(reg, 's1', sockets), null);
    fs.writeFileSync(path.join(reg, 'e-plain'), good);
    assert.deepEqual(findBrowser(reg, 's1', sockets), { endpoint: path.posix.join(sockets, 'browser', 'x.sock'), kind: 'chromium' });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a session\'s browser is the one bound to its name in its own folder; a file that is cut, another\'s, or that names no pipe of this computer is none', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-found-'));
  try {
    const reg = registryDir(dir, 's1');
    assert.equal(reg, path.join(dir, 'sessions', 's1', 'browser'));
    assert.throws(() => registryDir(dir, '../s1'), /not a session id/);
    const sockets = socketsDir(dir);
    assert.equal(findBrowser(reg, 's1', sockets), null, 'no folder: none');
    fs.mkdirSync(reg, { recursive: true });
    assert.equal(findBrowser(reg, 's1', sockets), null);
    const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\pw-x' : path.posix.join(sockets!, 'browser', 'pw-x.sock');
    fs.mkdirSync(path.join(reg, 'folder'));
    fs.writeFileSync(path.join(reg, 'a'), '{"title": "fleet-s1", "endp');
    fs.writeFileSync(path.join(reg, 'b'), JSON.stringify({ title: bindName('other'), endpoint: pipe }));
    fs.writeFileSync(path.join(reg, 'c'), JSON.stringify({ title: bindName('s1'), endpoint: 'ws://203.0.113.5:1/' }));
    fs.writeFileSync(path.join(reg, 'd'), 'null');
    assert.equal(findBrowser(reg, 's1', sockets), null);
    fs.writeFileSync(path.join(reg, 'e'), JSON.stringify({ title: bindName('s1'), endpoint: pipe, browser: { browserName: 'firefox' }, playwrightLib: '/somewhere/else' }));
    assert.deepEqual(findBrowser(reg, 's1', sockets), { endpoint: pipe, kind: 'firefox' });
    fs.writeFileSync(path.join(reg, 'e'), JSON.stringify({ title: bindName('s1'), endpoint: pipe, browser: { browserName: '../../x' } }));
    assert.deepEqual(findBrowser(reg, 's1', sockets), { endpoint: pipe, kind: 'chromium' }, 'a kind it does not know is never a path');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
