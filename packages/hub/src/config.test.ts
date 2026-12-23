// What the hub does before it is a hub: a configuration it refuses ends the start with nothing opened, written or served, and a number
// that makes no sense gives way to its default.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HUB_EXIT_REFUSED } from '@fleet/protocol';
import { readHubEnv } from './config.ts';

test('A-14 AC-1 (a malformed file): the hub names the line and ends with the code its keeper knows, before it writes anything or opens a port', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-refused-'));
  try {
    const file = path.join(dir, 'lives.json'); // the one FLEET_DOMAINS names, outside the hub's data
    fs.writeFileSync(file, '{ "domains": [\n  { "id": "bakery" "name": "The bakery" }\n] }');
    const hub = spawnSync(process.execPath, [fileURLToPath(new URL('../bin/fleet-hub.mjs', import.meta.url))], {
      encoding: 'utf8', timeout: 150_000, killSignal: 'SIGKILL', // only ends a hang: on a busy computer a start took over a minute
      // Were it to start after all: nothing of it may leave this folder or this computer, nor wake anybody.
      env: { ...process.env, NODE_OPTIONS: '', GEMINI_API_KEY: '', FLEET_HUB_PORT: '0', FLEET_HUB_DATA: path.join(dir, 'data'), FLEET_DOMAINS: file, FLEET_LYSICA_KEEP: 'off', FLEET_MEMORY_EMBED: 'off', FLEET_VAULT_KEY: 'file', FLEET_PLUGINS: 'off' },
    });
    assert.equal(hub.status, HUB_EXIT_REFUSED, `${hub.stdout}${hub.stderr}`);
    assert.equal(hub.stdout, '', 'it said nothing of a start');
    assert.ok(hub.stderr.includes(`${file}:2: a , or a } is missing`), hub.stderr);
    assert.deepEqual(fs.readdirSync(dir), ['lives.json'], 'no data folder, so no database, secrets, vault, event door or plugin, was made');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a number that makes no sense is said and its default holds, so a typo never switches off «the owner typing wins», the heartbeat or the port', (t) => {
  const said: string[] = [];
  t.mock.method(console, 'error', (line: string) => { said.push(line); });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-numbers-'));
  const read = (env: NodeJS.ProcessEnv) => { said.length = 0; const c = readHubEnv({ FLEET_HUB_DATA: dir, ...env }, false); return [c.port, c.hub.humanActiveMs, c.hub.heartbeatMs]; };
  try {
    assert.deepEqual([read({}), said], [[7300, 10_000, 15_000], []]);
    assert.deepEqual([read({ FLEET_HUB_PORT: '0', FLEET_HUMAN_ACTIVE_MS: '0', FLEET_HEARTBEAT_MS: '1000' }), said], [[0, 0, 1000], []]);
    assert.deepEqual([read({ FLEET_HUB_PORT: '', FLEET_HUMAN_ACTIVE_MS: ' ', FLEET_HEARTBEAT_MS: '' }), said], [[7300, 10_000, 15_000], []], 'an empty one is unset');
    assert.deepEqual(read({ FLEET_HUB_PORT: '73OO', FLEET_HUMAN_ACTIVE_MS: '10s', FLEET_HEARTBEAT_MS: '15s' }), [7300, 10_000, 15_000]);
    assert.deepEqual(said, [
      '[fleet-hub] FLEET_HUB_PORT=73OO is not a whole number from 0 to 65535: using the default',
      '[fleet-hub] FLEET_HUMAN_ACTIVE_MS=10s is not a whole number of ms from 0 to 86400000: using the default',
      '[fleet-hub] FLEET_HEARTBEAT_MS=15s is not a whole number of ms from 100 to 3600000: using the default',
    ]);
    // This one has no default to go back to: the owner reads that nothing is capped.
    const cap = (raw: string) => { said.length = 0; return [readHubEnv({ FLEET_HUB_DATA: dir, FLEET_MAX_SESSIONS_PER_ACCOUNT: raw }, false).hub.maxSessionsPerAccount, ...said]; };
    assert.deepEqual([cap('2'), cap('2x')], [[2], [undefined, '[fleet-hub] FLEET_MAX_SESSIONS_PER_ACCOUNT=2x is not a whole number from 1 to 1000: no cap per account holds until it is fixed']]);
    // Past what a timer can count, Node fires it at once and again without end.
    assert.deepEqual(read({ FLEET_HEARTBEAT_MS: '9999999999' }), [7300, 10_000, 15_000]);
    assert.equal(said.length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
