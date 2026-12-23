// An error a plugin throws where nobody waits reaches the process: it is told under the plugin's name, without its words,
// and the hub and every other connection go on. In a process of its own, since a test runner takes such errors for its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { inHub, inPlugin, strayed } from './guard.ts';

test('a plugin that throws at nobody costs its own call, and neither the hub nor anyone else\'s connection', { timeout: 160_000 }, async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./stray.testkit.ts', import.meta.url))], { timeout: 150_000 }); // only ends a hang: on a busy computer its start alone took most of a minute
  const r = JSON.parse(stdout.trim().split('\n').at(-1)!);
  assert.deepEqual(r.fatal, [], 'none was taken for the hub\'s own');
  assert.equal(r.leaks, false, 'nor are its words in the log');
  assert.deepEqual(r.says, { good: 'ok', hangs: 'error', forgets: 'ok', listener: 'ok', listens: 'stale', draws: 'ok', presses: 'ok' });
  assert.equal(r.hangs, 1, 'it is read again later, not at once');
  assert.match(r.pressed, /did not work/, 'whoever pressed is not left waiting');
  for (const p of ['hangs', 'forgets', 'listener', 'listens', 'draws', 'presses']) assert.ok(r.logs.some((l: string) => l.startsWith(p) && /an error nobody waited for/.test(l)), `${p} is named: ${r.logs.join(' | ')}`);
  assert.ok(!r.logs.some((l: string) => l.startsWith('good') && /error/i.test(l)));
});

test('what a plugin asks of the hub runs as the hub\'s own: a fault there is not the plugin\'s', () => {
  const told: unknown[] = [];
  const here = () => strayed(new Error('x'), true);
  assert.equal(here(), false);
  assert.equal(inPlugin((e) => told.push(e), here), true);
  assert.equal(inPlugin((e) => told.push(e), () => inHub(here)), false);
  assert.equal(inPlugin(() => { throw new Error('telling it failed'); }, here), true);
  assert.equal(told.length, 1);
});
