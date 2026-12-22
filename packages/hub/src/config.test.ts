// What the hub does before it is a hub: a configuration it refuses ends the start with nothing opened, written or served.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HUB_EXIT_REFUSED, RpcMethods } from '@fleet/protocol';
import { readHubEnv } from './config.ts';

test('A-14 AC-1 (a malformed file): the hub names the line and ends with the code its keeper knows, before it writes anything or opens a port', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-refused-'));
  try {
    const file = path.join(dir, 'lives.json'); // the one FLEET_DOMAINS names, outside the hub's data
    fs.writeFileSync(file, '{ "domains": [\n  { "id": "bakery" "name": "The bakery" }\n] }');
    const hub = spawnSync(process.execPath, [fileURLToPath(new URL('../bin/fleet-hub.mjs', import.meta.url))], {
      encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL',
      // Were it to start after all: nothing of it may leave this folder or this computer, nor wake anybody.
      env: { ...process.env, NODE_OPTIONS: '', GEMINI_API_KEY: '', FLEET_HUB_PORT: '0', FLEET_HUB_DATA: path.join(dir, 'data'), FLEET_DOMAINS: file, FLEET_LYSICA_KEEP: 'off', FLEET_MEMORY_EMBED: 'off', FLEET_VAULT_KEY: 'file', FLEET_PLUGINS: 'off' },
    });
    assert.equal(hub.status, HUB_EXIT_REFUSED, `${hub.stdout}${hub.stderr}`);
    assert.equal(hub.stdout, '', 'it said nothing of a start');
    assert.ok(hub.stderr.includes(`${file}:2: a , or a } is missing`), hub.stderr);
    assert.deepEqual(fs.readdirSync(dir), ['lives.json'], 'no data folder, so no database, secrets, vault, event door or plugin, was made');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a heartbeat or typing window that is no number is said and left at its default: no socket is pinged every millisecond, and node.update still takes it', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-config-'));
  const said = t.mock.method(console, 'error', () => undefined);
  try {
    const read = (env: NodeJS.ProcessEnv) => readHubEnv({ FLEET_HUB_DATA: dir, ...env }, false).hub;
    for (const typo of ['15s', 'abc', '-1', '1e10']) {
      const hub = read({ FLEET_HEARTBEAT_MS: typo, FLEET_HUMAN_ACTIVE_MS: typo });
      assert.deepEqual([hub.heartbeatMs, hub.humanActiveMs], [15_000, 10_000], typo);
    }
    const said15s = said.mock.calls.map((c) => String(c.arguments[0])).filter((l) => l.includes('=15s'));
    assert.deepEqual(said15s, [
      '[fleet-hub] FLEET_HUMAN_ACTIVE_MS=15s is not a whole number from 0 to 2147483647: using the default',
      '[fleet-hub] FLEET_HEARTBEAT_MS=15s is not a number from 0 to 2147483647: using the default',
    ]);
    assert.equal(read({ FLEET_HUMAN_ACTIVE_MS: '2500.5' }).humanActiveMs, 10_000, 'a whole number only');
    assert.deepEqual([read({}).heartbeatMs, read({ FLEET_HEARTBEAT_MS: '20' }).heartbeatMs, read({ FLEET_HEARTBEAT_MS: '30000' }).heartbeatMs], [15_000, 100, 30_000]);
    assert.deepEqual([read({}).humanActiveMs, read({ FLEET_HUMAN_ACTIVE_MS: '0' }).humanActiveMs, read({ FLEET_HUMAN_ACTIVE_MS: '2500' }).humanActiveMs], [10_000, 0, 2500]);
    const update = (humanActiveMs: number) => RpcMethods['node.update'].safeParse(JSON.parse(JSON.stringify({ release: 'a'.repeat(40), humanActiveMs }))).success;
    assert.equal(update(read({ FLEET_HUMAN_ACTIVE_MS: '10s' }).humanActiveMs), true);
    assert.equal(update(Number('10s')), false, 'what it was before: NaN goes out as null, and every node refused the update');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
