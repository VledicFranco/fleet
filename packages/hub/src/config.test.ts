// What the hub does before it is a hub: a configuration it refuses ends the start with nothing opened, written or served.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HUB_EXIT_REFUSED } from '@fleet/protocol';

test('A-14 AC-1 (a malformed file): the hub names the line and ends with the code its keeper knows, before it writes anything or opens a port', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-refused-'));
  try {
    const file = path.join(dir, 'domains.json');
    fs.writeFileSync(file, '{ "domains": [\n  { "id": "bakery" "name": "The bakery" }\n] }');
    const hub = spawnSync(process.execPath, [fileURLToPath(new URL('../bin/fleet-hub.mjs', import.meta.url))], {
      encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL',
      // Were it to start after all: nothing of it may leave this folder or this computer, nor wake anybody.
      env: { ...process.env, NODE_OPTIONS: '', GEMINI_API_KEY: '', FLEET_HUB_PORT: '0', FLEET_HUB_DATA: dir, FLEET_DOMAINS: '', FLEET_LYSICA_KEEP: 'off', FLEET_MEMORY_EMBED: 'off', FLEET_VAULT_KEY: 'file', FLEET_PLUGINS: 'off' },
    });
    assert.equal(hub.status, HUB_EXIT_REFUSED, `${hub.stdout}${hub.stderr}`);
    assert.equal(hub.stdout, '', 'it said nothing of a start');
    assert.match(hub.stderr, /domains\.json:2: a , or a } is missing/);
    assert.deepEqual(fs.readdirSync(dir), ['domains.json'], 'no database, secrets or vault were made');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
