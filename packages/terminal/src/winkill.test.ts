import { spawn } from 'node:child_process';
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isAlive, nodePtySpawner, stopPty, type PtyProcess } from './index.ts';
import { closeReturnsAtOnce } from './winkill.ts';

const FIXTURE = fileURLToPath(new URL('../fixtures/console.mjs', import.meta.url));
const windows = { skip: process.platform !== 'win32' && 'Windows only', timeout: 25_000 };
const closing = { ...windows, skip: windows.skip || (!closeReturnsAtOnce() && 'Windows 11 24H2 or later only') };

function start(mode: string): { p: PtyProcess; ready: Promise<void>; notes: () => string[]; end: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-winkill-'));
  const file = path.join(dir, 'notes.txt');
  fs.writeFileSync(file, '');
  const p = nodePtySpawner({ file: process.execPath, args: [FIXTURE, file, mode], cwd: process.cwd(), env: process.env as Record<string, string>, cols: 80, rows: 10 });
  let out = '';
  const ready = new Promise<void>((resolve) => { p.onData((d) => { out += d; if (out.includes('READY')) resolve(); }); });
  return {
    p, ready,
    notes: () => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean),
    end: () => {
      if (!p.exit) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

test('on Windows, stopPty hangs up and the process has time to run what it runs on exit', closing, async () => {
  const s = start('normal');
  try {
    await s.ready;
    const exit = await stopPty(s.p);
    assert.equal(isAlive(s.p.pid), false, 'the process is gone');
    assert.equal(exit.exitCode, 0, 'it exited by itself');
    assert.deepEqual(s.notes(), ['SIGHUP', 'HOOK-DONE']);
  } finally { s.end(); }
});

test('on Windows, stopPty ends a process that ignores the hangup; typing and resizing meanwhile are harmless', closing, async () => {
  const s = start('stubborn');
  try {
    await s.ready;
    const t0 = Date.now();
    const stopped = stopPty(s.p, 700);
    s.p.write('x');
    s.p.resize(100, 20);
    await stopped;
    assert.equal(isAlive(s.p.pid), false, 'the process is gone');
    assert.ok(Date.now() - t0 < 4000, 'ended by Fleet, not by Windows 5 s after the hangup');
    assert.deepEqual(s.notes(), ['SIGHUP']);
  } finally { s.end(); }
});

test('on Windows, a kill ends the process at once, and a stop right after a start works', windows, async () => {
  const killed = start('stubborn');
  const early = start('normal');
  try {
    early.p.resize(100, 20);
    await stopPty(early.p);
    assert.equal(isAlive(early.p.pid), false, 'stopped before its first output');
    await killed.ready;
    const exited = new Promise((resolve) => { killed.p.onExit(resolve); });
    const t0 = Date.now();
    killed.p.kill('SIGKILL');
    await exited;
    assert.ok(Date.now() - t0 < 3000, 'killed by Fleet, not by Windows 5 s after the hangup');
    assert.equal(isAlive(killed.p.pid), false, 'killed');
    assert.deepEqual(killed.notes(), [], 'with no hangup first');
  } finally { early.end(); killed.end(); }
});

test('on Windows, a stop while a large write is still under way does not end this process', windows, async () => {
  const s = start('deaf');
  const uncaught: unknown[] = [];
  const note = (e: unknown) => { uncaught.push(e); };
  process.on('uncaughtException', note);
  try {
    await s.ready;
    s.p.write('x'.repeat(1_000_000));
    await stopPty(s.p, 300);
    assert.equal(isAlive(s.p.pid), false, 'the process is gone');
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(uncaught, []);
  } finally { process.off('uncaughtException', note); s.end(); }
});

test('on Windows, a stop ends a child that shares the console and ignores the hangup, and stays bounded', windows, async () => {
  const s = start('shared');
  try {
    await s.ready;
    const child = Number(/^CHILD (\d+)$/.exec(s.notes()[0])?.[1]);
    assert.ok(isAlive(child), 'the child is up');
    const t0 = Date.now();
    await stopPty(s.p, 700);
    assert.equal(isAlive(s.p.pid), false, 'the process is gone');
    assert.ok(Date.now() - t0 < 4000, 'bounded by the grace period, not by the child');
    for (let i = 0; i < 280 && isAlive(child); i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(isAlive(child), false, 'the child is gone');
  } finally { s.end(); }
});

test('on Windows, a stop reports the exit even while something else keeps printing to the console', windows, async () => {
  const noisy = start('noisy');
  const left = start('left');
  try {
    await Promise.all([noisy.ready, left.ready]);
    const t0 = Date.now();
    await stopPty(noisy.p, 700);
    assert.ok(noisy.p.exit, 'stopped: the exit is known when the stop ends');
    assert.equal(isAlive(noisy.p.pid), false);
    await stopPty(left.p);
    assert.equal(left.p.exit?.exitCode, 7, 'it had exited by itself');
    assert.ok(Date.now() - t0 < 4000, 'without waiting for the printers');
  } finally { noisy.end(); left.end(); }
});

test('on Windows before 24H2, a stop is a kill, and a resize queued before the first output does not end this process', windows, async () => {
  const release = mock.method(os, 'release', () => '10.0.22631');
  const uncaught: unknown[] = [];
  const note = (e: unknown) => { uncaught.push(e); };
  process.on('uncaughtException', note);
  const many = Array.from({ length: 5 }, () => start('normal'));
  try {
    for (const s of many) s.p.resize(100, 20);
    await Promise.all(many.map((s) => stopPty(s.p)));
    assert.ok(many.every((s) => s.p.exit && !isAlive(s.p.pid)), 'all gone');
    assert.deepEqual(many.flatMap((s) => s.notes()), [], 'no hangup');
    assert.deepEqual(uncaught, []);
  } finally { release.mock.restore(); process.off('uncaughtException', note); for (const s of many) s.end(); }
});

test('on Windows, sessions stopped together end one after another, each with its time to exit', closing, async () => {
  const many = Array.from({ length: 8 }, () => start('normal'));
  try {
    await Promise.all(many.map((s) => s.ready));
    const ended: number[] = [];
    await Promise.all(many.map(async (s) => { await stopPty(s.p); ended.push(Date.now()); }));
    assert.ok(many.every((s) => s.p.exit && !isAlive(s.p.pid)), 'all gone');
    assert.ok(ended[7] - ended[0] > 800, `spread out, not at once: ${ended[7] - ended[0]} ms`);
    for (const s of many) assert.deepEqual(s.notes(), ['SIGHUP', 'HOOK-DONE']);
  } finally { for (const s of many) s.end(); }
});

test('on Windows, a process that has just killed its PTY can exit at once', windows, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-winexit-'));
  const file = path.join(dir, 'child.mjs');
  // The 40 ms of work are what makes process.exit hang here every time: the death is reported meanwhile.
  fs.writeFileSync(file, `
    import { exitAfterKill, nodePtySpawner } from ${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, 'index.ts')).href)};
    const p = nodePtySpawner({ file: process.execPath, args: ['-e', 'console.log("READY"); setTimeout(() => {}, 15000)'], cwd: process.cwd(), env: { ...process.env }, cols: 80, rows: 10 });
    let out = '';
    p.onData((d) => {
      out += d;
      if (!out.includes('READY')) return;
      p.kill('SIGKILL');
      for (const t0 = Date.now(); Date.now() - t0 < 40;);
      exitAfterKill(1);
    });`);
  const child = spawn(process.execPath, ['--import', 'tsx', file], { stdio: 'ignore' });
  const hung = setTimeout(() => child.kill('SIGKILL'), 10_000);
  try {
    const t0 = Date.now();
    const code = await new Promise((resolve) => { child.on('exit', resolve); });
    assert.equal(code, 1);
    assert.ok(Date.now() - t0 < 9000, 'it did not hang');
  } finally { clearTimeout(hung); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});

test('closing a console returns at once from Windows 11 24H2 on', () => {
  assert.equal(closeReturnsAtOnce('10.0.26100'), true);
  assert.equal(closeReturnsAtOnce('10.0.22631'), false, 'Windows 11 23H2');
  assert.equal(closeReturnsAtOnce('10.0.19045'), false, 'Windows 10');
});
