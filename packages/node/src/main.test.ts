// What the node says of its settings before it is a node: the process itself, ended for want of its token before it opens anything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NODE_EXIT_REFUSED } from '@fleet/protocol';

test('a node says every number of its settings that makes no sense, and what holds instead: its limits start nothing new, the rest its default', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-node-settings-'));
  try {
    const run = (env: Record<string, string>) => {
      const p = spawnSync(process.execPath, [fileURLToPath(new URL('../bin/fleet-node.mjs', import.meta.url))], {
        encoding: 'utf8', timeout: 150_000, killSignal: 'SIGKILL', // only ends a hang: on a busy computer a start took over a minute
        env: { ...process.env, NODE_OPTIONS: '', FLEET_NODE_TOKEN: '', FLEET_NODE_DATA: path.join(dir, 'data'), FLEET_HUB_URL: 'ws://127.0.0.1:1', ...env },
      });
      assert.equal(p.status, NODE_EXIT_REFUSED, `${p.stdout}${p.stderr}`);
      assert.deepEqual(fs.readdirSync(dir), [], 'nothing was opened');
      return p.stderr.trim().split(/\r?\n/).slice(0, -1); // the last line asks for the token
    };
    assert.deepEqual(run({ FLEET_MAX_SESSIONS: '8', FLEET_MAX_MEMORY_MB: '7168', FLEET_HEARTBEAT_MS: '15000', FLEET_FIRST_PROMPT_MS: '300000', FLEET_USAGE_CHECK_MS: '0' }), []);
    assert.deepEqual(run({ FLEET_USAGE_CHECK_MS: '15' }), ['[fleet-node] FLEET_USAGE_CHECK_MS=15 is not a whole number of ms from 3000 to 3600000: using the default'], 'AUTO-USAGE: minutes, meant as such, would be a claude started without a pause');
    assert.deepEqual(run({ FLEET_MAX_SESSIONS: '8x', FLEET_MAX_MEMORY_MB: '7GB', FLEET_HEARTBEAT_MS: '15s', FLEET_FIRST_PROMPT_MS: '5m', FLEET_USAGE_CHECK_MS: '15m' }), [
      '[fleet-node] FLEET_HEARTBEAT_MS=15s is not a whole number of ms from 100 to 3600000: using the default',
      '[fleet-node] FLEET_FIRST_PROMPT_MS=5m is not a whole number of ms from 1000 to 3600000: using the default',
      '[fleet-node] FLEET_USAGE_CHECK_MS=15m is not a whole number of ms from 3000 to 3600000: using the default',
      '[fleet-node] node session cap unreadable: FLEET_MAX_SESSIONS=8x is not a whole number from 0 to 1000. No new work starts on this node until it is fixed',
      '[fleet-node] node memory cap unreadable: FLEET_MAX_MEMORY_MB=7GB is not a whole number of MB from 1 to 1000000. No new work starts on this node until it is fixed',
    ]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
