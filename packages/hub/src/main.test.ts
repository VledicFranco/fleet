// Where the hub listens when nobody says (O-15): Fleet's page has no password, so whoever reaches its port is the owner (ADR-013,
// the threat model's TM-3). The real process starts, and the address is the one its first server really has, not a setting read back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readHubEnv } from './config.ts';

/** Loaded before the process: the first server it opens ends it, with the address that server has. So nothing is served nor left running. */
const FIRST_SERVER = `data:text/javascript,${encodeURIComponent(`
import { subscribe } from 'node:diagnostics_channel';
import { writeSync } from 'node:fs';
subscribe('tracing:net.server.listen:asyncEnd', ({ server }) => { writeSync(1, 'BOUND ' + server.address().address); process.exit(0); });`)}`;

/** The address the hub's first server has, started with nothing set but `more`; all it said when it opened none. `keeper`: with a keeper's channel. */
async function firstBound(more: NodeJS.ProcessEnv, keeper = false): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-bound-'));
  try {
    const hub = spawn(process.execPath, ['--import', FIRST_SERVER, fileURLToPath(new URL('../bin/fleet-hub.mjs', import.meta.url))], {
      stdio: keeper ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
      timeout: 80_000, killSignal: 'SIGKILL', // only ends a hang: on a busy computer a start took over a minute
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(FLEET|GEMINI)_/i.test(name))), NODE_OPTIONS: '',
        // Nothing of it leaves this folder or this computer.
        FLEET_HUB_PORT: '0', FLEET_HUB_DATA: path.join(dir, 'data'), FLEET_LYSICA_KEEP: 'off', FLEET_MEMORY_EMBED: 'off', FLEET_VAULT_KEY: 'file', FLEET_PLUGINS: 'off', ...more,
      },
    });
    let said = '';
    for (const out of [hub.stdout, hub.stderr]) out?.on('data', (d) => { said += d; });
    await new Promise((resolve, reject) => hub.once('close', resolve).once('error', reject));
    return /BOUND (\S+)/.exec(said)?.[1] ?? `no server: ${said}`;
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
}

test('O-15 AC-1: a hub told no address listens on 127.0.0.1 alone', async () => {
  assert.equal(await firstBound({}), '127.0.0.1');
  // An address the owner writes is the one it has, so the line above reads where it listens (macOS has no second loopback address).
  if (process.platform !== 'darwin') assert.equal(await firstBound({ FLEET_HUB_HOST: '127.0.0.2' }), '127.0.0.2');
});

test('O-15: an empty FLEET_HUB_HOST tells the hub no address', async () => {
  assert.equal(await firstBound({ FLEET_HUB_HOST: '' }), '127.0.0.1');
  // Nor does the URL that Lysica's tools are given lose its host (a data folder that is not there: no domains file of anybody's is read).
  assert.equal(readHubEnv({ FLEET_HUB_DATA: path.join(import.meta.dirname, 'no-such-folder'), FLEET_HUB_HOST: '' }, false).publicUrl, 'http://127.0.0.1:7300');
});

test('O-15 AC-2: the hub that fleet-keeper runs listens on 127.0.0.1 alone, whatever FLEET_HUB_HOST says: that is the keeper\'s port', async () => {
  assert.equal(await firstBound({ FLEET_KEEPER: '1', FLEET_HUB_HOST: '0.0.0.0' }, true), '127.0.0.1');
});
