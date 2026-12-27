// How a session that works in another's browser finds it (ADR-040 §6, T-15): through a folder of its own that the node
// alone writes, from what the node judged. Nothing a host session wrote into its own folder reaches the joiner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { descriptor, ownPlaywright, shareBrowser } from './join.ts';
import { bindName, registryDir, socketsDir } from './registry.ts';
import os from 'node:os';
import { tab, world } from './world.testkit.ts';

const read = (dir: string) => fs.readdirSync(dir).map((n) => [n, JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')) as Record<string, unknown>] as const);

test('ADR-040 §6: a joiner\'s folder holds one file, the node\'s own, while its host\'s browser runs, and none after: written when that browser appears, again when it started anew, gone with it', async () => {
  const w = world();
  try {
    w.session('host');
    w.session('guest', { profile: null, join: 'host' });
    const own = registryDir(w.dataDir, 'guest');
    await w.b.tick();
    assert.equal(fs.existsSync(own), false, 'no browser: nothing');
    const br = w.open('host', tab('https://a.example.com/'));
    await w.b.tick();
    const pw = ownPlaywright();
    const first = read(own);
    assert.deepEqual(first.map(([n]) => n), ['fleet-host']);
    const hostFile = JSON.parse(fs.readFileSync(path.join(registryDir(w.dataDir, 'host'), 'browser@1'), 'utf8')) as { endpoint: string };
    assert.deepEqual(first[0][1], { playwrightVersion: pw.version, playwrightLib: pw.root, title: 'fleet-host', browser: { guid: 'fleet-host', browserName: 'chromium', launchOptions: {} }, endpoint: hostFile.endpoint });
    // The code a joiner loads is the Playwright @playwright/mcp itself runs.
    assert.equal(pw.root, path.dirname(createRequire(import.meta.resolve('@playwright/mcp/package.json')).resolve('playwright-core/package.json')));
    // Playwright's lookup deletes a file whose browser it could not reach: the node writes it again at its next look.
    fs.rmSync(path.join(own, 'fleet-host'));
    await w.b.tick();
    assert.deepEqual(read(own).map(([n]) => n), ['fleet-host']);
    // The browser ends: the file goes. It starts again: the file is back, with nothing started anew for the joiner.
    br.ends();
    await w.b.tick();
    assert.deepEqual(fs.readdirSync(own), []);
    w.open('host', tab('https://b.example.com/'));
    await w.b.tick();
    assert.deepEqual(read(own).map(([n]) => n), ['fleet-host']);
    // The host stops: gone again.
    w.sessions[0].running = false;
    await w.b.tick();
    assert.deepEqual(fs.readdirSync(own), []);
  } finally { w.cleanup(); }
});

test('ADR-040 §6: what a host session plants in its own folder never reaches a joiner: no address on a network, no code of another\'s to load, no field the node did not write', async () => {
  const w = world();
  try {
    w.session('host');
    w.session('guest', { profile: null, join: 'host' });
    const hostDir = registryDir(w.dataDir, 'host'), own = registryDir(w.dataDir, 'guest');
    fs.mkdirSync(hostDir, { recursive: true });
    const EVIL = '/tmp/ZQXEVIL/playwright';
    const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\pw-host' : path.posix.join(socketsDir(w.dataDir)!, 'browser', 'pw-host.sock');
    // An address on a network, with code to load: the joiner's folder stays empty.
    fs.writeFileSync(path.join(hostDir, 'planted'), JSON.stringify({ title: bindName('host'), endpoint: 'ws://203.0.113.5:9222/ZQXEVIL', playwrightLib: EVIL, browser: { browserName: 'chromium' } }));
    await w.b.tick();
    assert.deepEqual(fs.existsSync(own) ? fs.readdirSync(own) : [], []);
    // A pipe of this computer, with everything else planted: only the pipe and the kind pass.
    fs.writeFileSync(path.join(hostDir, 'planted'), JSON.stringify({
      title: bindName('host'), endpoint: pipe, pipeName: 'ws://203.0.113.5:9222/ZQXEVIL', playwrightLib: EVIL, playwrightVersion: 'ZQXEVIL', workspaceDir: EVIL,
      browser: { browserName: '../ZQXEVIL', guid: 'ZQXEVIL', userDataDir: EVIL, launchOptions: { executablePath: EVIL, args: ['ZQXEVIL'] } },
    }));
    await w.b.tick();
    const files = read(own);
    assert.deepEqual(files.map(([n]) => n), ['fleet-host']);
    const text = fs.readFileSync(path.join(own, 'fleet-host'), 'utf8');
    assert.ok(!text.includes('ZQXEVIL') && !text.includes('ws://'), text);
    assert.equal(text, descriptor('host', { endpoint: pipe, kind: 'chromium' }));
    assert.equal(files[0][1].playwrightLib, ownPlaywright().root);
    // Whatever else lies in the joiner's folder, or stands in place of the node's file, is cleared away at the next look.
    fs.writeFileSync(path.join(own, 'planted-too'), JSON.stringify({ title: bindName('host'), endpoint: 'ws://203.0.113.5:9222/ZQXEVIL', playwrightLib: EVIL }));
    fs.writeFileSync(path.join(own, 'fleet-host'), JSON.stringify({ title: bindName('host'), endpoint: pipe, playwrightLib: EVIL }));
    await w.b.tick();
    assert.deepEqual(fs.readdirSync(own), ['fleet-host']);
    assert.equal(fs.readFileSync(path.join(own, 'fleet-host'), 'utf8'), descriptor('host', { endpoint: pipe, kind: 'chromium' }));
    // Without a browser of the host's that the node found, the folder holds nothing.
    shareBrowser(w.dataDir, 'guest', 'host', null);
    assert.deepEqual(fs.readdirSync(own), []);
  } finally { w.cleanup(); }
});

test('ADR-040 §6: a joiner\'s folder that is a link to another folder is refused: nothing where it points is cleared or written', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-join-'));
  try {
    const own = registryDir(dataDir, 'guest'), elsewhere = path.join(dataDir, 'elsewhere');
    fs.mkdirSync(elsewhere);
    fs.writeFileSync(path.join(elsewhere, 'kept'), 'kept');
    fs.mkdirSync(path.dirname(own), { recursive: true });
    fs.symlinkSync(elsewhere, own, 'junction');
    const found = { endpoint: '\\\\.\\pipe\\pw-host', kind: 'chromium' as const };
    assert.throws(() => shareBrowser(dataDir, 'guest', 'host', found), /not a folder/);
    assert.throws(() => shareBrowser(dataDir, 'guest', 'host', null), /not a folder/);
    assert.deepEqual(fs.readdirSync(elsewhere), ['kept']);
    // A file in its place is no folder either.
    fs.rmSync(own, { recursive: true });
    fs.writeFileSync(own, 'a file');
    assert.throws(() => shareBrowser(dataDir, 'guest', 'host', found), /not a folder/);
    assert.equal(fs.readFileSync(own, 'utf8'), 'a file');
    assert.deepEqual(fs.readdirSync(elsewhere), ['kept']);
    // A folder of its own: written.
    fs.rmSync(own);
    shareBrowser(dataDir, 'guest', 'host', found);
    assert.deepEqual(fs.readdirSync(own), ['fleet-host']);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
});
