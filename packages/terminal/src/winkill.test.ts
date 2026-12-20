import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAlive, nodePtySpawner, stopPty, type PtyProcess } from './index.ts';

const FIXTURE = fileURLToPath(new URL('../fixtures/console.mjs', import.meta.url));
const windows = { skip: process.platform !== 'win32' && 'Windows only', timeout: 25_000 };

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

test('on Windows, stopPty hangs up and the process has time to run what it runs on exit', windows, async () => {
  const s = start('normal');
  try {
    await s.ready;
    const exit = await stopPty(s.p);
    assert.equal(isAlive(s.p.pid), false, 'the process is gone');
    assert.equal(exit.exitCode, 0, 'it exited by itself');
    assert.deepEqual(s.notes(), ['SIGHUP', 'HOOK-DONE']);
  } finally { s.end(); }
});

test('on Windows, stopPty ends a process that ignores the hangup; typing and resizing meanwhile are harmless', windows, async () => {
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
