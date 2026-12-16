// A release's build tools (procs.ts): what they see of the keeper's environment, and that nothing they start outlives
// them or the keeper. The stand-ins are `node -e` scripts that start a grandchild in their own process group.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capture, stopAll } from './procs.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const gone = async (pid: number) => { for (let i = 0; i < 40 && alive(pid); i++) await sleep(50); return !alive(pid); };

/** A script that starts a grandchild (same group), writes its pid to `pidFile`, then does `then`. */
const parent = (pidFile: string, then: string, stdio = "'ignore'") =>
  `const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ${stdio} });` +
  `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(c.pid)); ${then}`;

test('a build tool sees no credential of the keeper (P-3)', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { CLAUDE_CODE_OAUTH_TOKEN: 'secret-1', ANTHROPIC_API_KEY: 'secret-2', GEMINI_API_KEY: 'secret-3', FLEET_NODE_TOKEN: 'secret-4' });
  try {
    const r = await capture(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.env))'], { timeoutMs: 10_000 });
    assert.equal(r.code, 0);
    assert.doesNotMatch(r.out, /secret-/);
    const env = JSON.parse(r.out) as Record<string, string>;
    assert.equal(env.GIT_TERMINAL_PROMPT, '0');
    assert.equal(env.GIT_NO_REPLACE_OBJECTS, '1');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  }
});

test('nothing a build tool started survives it: after it exits, when it holds its output open, when the keeper stops', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-keeper-procs-'));
  try {
    const left = path.join(dir, 'left');
    assert.equal((await capture(process.execPath, ['-e', parent(left, 'process.exit(0)')], { timeoutMs: 10_000 })).code, 0);
    assert.ok(await gone(Number(fs.readFileSync(left, 'utf8'))), 'a leftover in its group is ended once it exits');

    const holder = path.join(dir, 'holder');
    const t0 = Date.now();
    const held = await capture(process.execPath, ['-e', parent(holder, 'process.exit(3)', "'inherit'")], { timeoutMs: 60_000 });
    assert.equal(held.code, 3);
    assert.ok(Date.now() - t0 < 10_000, 'a grandchild holding the output does not hold the build up');
    assert.ok(await gone(Number(fs.readFileSync(holder, 'utf8'))));

    const busy = path.join(dir, 'busy');
    const running = capture(process.execPath, ['-e', parent(busy, 'setInterval(() => {}, 1000)')], { timeoutMs: 60_000 });
    for (let i = 0; i < 100 && !fs.existsSync(busy); i++) await sleep(50);
    stopAll();
    const r = await running;
    assert.notEqual(r.code, 0);
    assert.ok(await gone(Number(fs.readFileSync(busy, 'utf8'))), 'the keeper stopping ends the whole group');
    const after = await capture(process.execPath, ['-e', 'process.exit(0)'], { timeoutMs: 10_000 });
    assert.deepEqual(after, { code: -1, out: '', err: 'the keeper is stopping' }, 'the next step of a build does not start');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
