// Where fleet-keeper holds the hub's port when nobody says (O-15): Fleet's page has no password, so whoever reaches it is the owner
// (ADR-013, the threat model's TM-3). The real process starts, and the address is the one its server really has, not a setting read back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Loaded before the process: the first server it opens ends it, with the address that server has. So it starts no hub and nothing is left running. */
const FIRST_SERVER = `data:text/javascript,${encodeURIComponent(`
import { subscribe } from 'node:diagnostics_channel';
import { writeSync } from 'node:fs';
subscribe('tracing:net.server.listen:asyncEnd', ({ server }) => { writeSync(1, 'BOUND ' + server.address().address); process.exit(0); });`)}`;

/** The address its first server has, started with nothing set but `more`; all it said when it opened none. */
function firstBound(more: NodeJS.ProcessEnv): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-keeper-bound-'));
  try {
    const keeper = spawnSync(process.execPath, ['--import', FIRST_SERVER, fileURLToPath(new URL('../bin/fleet-keeper.mjs', import.meta.url)), 'hub'], {
      encoding: 'utf8', timeout: 80_000, killSignal: 'SIGKILL', // only ends a hang: on a busy computer a start took over a minute
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(FLEET|GEMINI)_/i.test(name))), NODE_OPTIONS: '',
        // The hub's too: were it to start one after all, nothing of it leaves this folder.
        FLEET_HUB_PORT: '0', FLEET_KEEPER_DATA: path.join(dir, 'keeper'), FLEET_HUB_DATA: path.join(dir, 'hub'), FLEET_LYSICA_KEEP: 'off', FLEET_MEMORY_EMBED: 'off', FLEET_VAULT_KEY: 'file', FLEET_PLUGINS: 'off', ...more,
      },
    });
    const said = `${keeper.stdout}${keeper.stderr}`;
    return /BOUND (\S+)/.exec(said)?.[1] ?? `no server: ${said}`;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const skip = process.platform === 'win32' && 'fleet-keeper refuses Windows';

test('O-15 AC-2: fleet-keeper told no address holds the hub\'s port on 127.0.0.1 alone', { skip }, () => {
  assert.equal(firstBound({}), '127.0.0.1');
  // An address the owner writes is the one it has, so the line above reads where it listens (macOS has no second loopback address).
  if (process.platform !== 'darwin') assert.equal(firstBound({ FLEET_HUB_HOST: '127.0.0.2' }), '127.0.0.2');
});

test('O-15: an empty FLEET_HUB_HOST tells fleet-keeper no address', { skip }, () => {
  assert.equal(firstBound({ FLEET_HUB_HOST: '' }), '127.0.0.1');
});
