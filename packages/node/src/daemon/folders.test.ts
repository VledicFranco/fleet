// Where a session may run and how its folder is written (workdirs/cwd.ts), as the daemon and its done-check use it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NodeToHub } from '@fleet/protocol';
import { realPath, realPathAsync } from '../util.ts';
import { resolveCwd } from '../workdirs/index.ts';
import { checkFile } from './check.ts';
import { Daemon } from './daemon.ts';

const base = realPath(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-folders-')));
test.after(() => fs.rmSync(base, { recursive: true, force: true }));
const daemon = (root: string) => new Daemon({ name: 'pc', dataDir: path.join(base, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 't', roots: [root], claudeBin: 'claude', maxSessions: 1, version: '0' });

test('a session runs in an existing folder inside a root, its links followed, and nowhere else', async () => {
  const [root, outside] = ['root', 'outside'].map((d) => path.join(base, d));
  for (const d of [path.join(root, 'app'), outside]) fs.mkdirSync(d, { recursive: true });
  fs.symlinkSync(path.join(root, 'app'), path.join(root, 'link'), 'junction');
  fs.symlinkSync(outside, path.join(root, 'out'), 'junction');
  fs.writeFileSync(path.join(root, 'file'), 'x');
  assert.equal(await resolveCwd([root], path.join(root, 'app')), path.join(root, 'app'));
  assert.equal(await resolveCwd([root], path.join(root, 'link')), path.join(root, 'app'));
  await assert.rejects(resolveCwd([root], path.join(root, 'out')), /outside the allowed roots/);
  await assert.rejects(resolveCwd([root], path.join(root, 'none')), /does not exist/);
  await assert.rejects(resolveCwd([root], path.join(root, 'file')), /does not exist/);
});

test('a folder nobody can find yet (its server is off) holds up nothing else the hub asks', async (t) => {
  const root = path.join(base, 'busy');
  const dead = path.join(root, 'server');
  fs.mkdirSync(path.join(root, 'app'), { recursive: true });
  const d = daemon(root);
  const answers: Array<Extract<NodeToHub, { t: 'rpc.result' }>> = [];
  const inside = d as unknown as { send(m: NodeToHub): void; onHubMessage(m: unknown): Promise<void> };
  inside.send = (m) => { if (m.t === 'rpc.result') answers.push(m); };
  const { stat } = fs.promises;
  let giveUp = (_e: Error): void => undefined;
  t.mock.method(fs.promises, 'stat', (p: string) => (p === dead ? new Promise((_resolve, reject) => { giveUp = reject; }) : stat(p)));
  const held = ['existsSync', 'statSync', 'realpathSync'].map((name) => t.mock.method(fs, name as 'existsSync'));
  const lost = inside.onHubMessage({ t: 'rpc', id: 1, method: 'workdirs.resolve', params: { cwd: dead } });
  await inside.onHubMessage({ t: 'rpc', id: 2, method: 'workdirs.resolve', params: { cwd: path.join(root, 'app') } });
  assert.deepEqual(answers, [{ t: 'rpc.result', id: 2, ok: true, result: { cwd: path.join(root, 'app') } }]);
  assert.deepEqual(held.flatMap((m) => m.mock.calls.map((c) => c.arguments[0])).filter((p) => p === dead), [], 'nothing asked for it while holding the thread');
  giveUp(new Error('the network path was not found'));
  await lost;
  assert.deepEqual(answers.at(-1), { t: 'rpc.result', id: 1, ok: false, error: `cwd does not exist: ${dead}` });
});

test('a folder has the system\'s spelling, but on a mapped drive it keeps the drive, since cmd.exe runs in no server\'s path', async () => {
  const cases: Array<[why: string, given: string, system: string | null, walked: string, spelled: string]> = [
    ['a short name', 'C:\\BAKERY~1', 'C:\\Bakery', 'C:\\BAKERY~1', 'C:\\Bakery'],
    ['a mapped drive', 'Z:\\work', '\\\\server\\share\\work', 'Z:\\work', 'Z:\\work'],
    ['a link on a mapped drive', 'Z:\\link', '\\\\server\\share\\work', 'Z:\\work', 'Z:\\work'],
    ['a server\'s path, given as one', '\\\\SERVER\\share', '\\\\server\\share', '\\\\SERVER\\share', '\\\\server\\share'],
    ['a drive the system has no word for', 'R:\\work', null, 'R:\\work', 'R:\\work'],
    ['Linux', '/srv/link', '/srv/shop', '/srv/shop', '/srv/shop'],
  ];
  for (const [why, given, system, walked, spelled] of cases) {
    const native = (p: string) => { assert.equal(p, given); if (system === null) throw new Error('EISDIR'); return system; };
    const walk = (p: string) => { assert.equal(p, given); return walked; };
    assert.equal(realPath(given, native, walk), spelled, why);
    assert.equal(await realPathAsync(given, async (p) => native(p), async (p) => walk(p)), spelled, why);
  }
  const none = path.join(base, 'none');
  assert.throws(() => realPath(none), { code: 'ENOENT' });
  await assert.rejects(realPathAsync(none), { code: 'ENOENT' });
});

/** The short name Windows gave a folder (`BAKERY~1`), in its full path; null: none (a volume may be set not to make them). */
function shortName(folder: string): string | null {
  const said = spawnSync('cmd.exe', ['/d', '/c', `for %I in ("${folder}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true }).stdout.trim();
  return /~\d/.test(path.basename(said)) ? path.join(path.dirname(folder), path.basename(said)) : null;
}

test('on Windows a folder has one spelling: its short name and other letters are its full name as it is on the disk', { skip: process.platform !== 'win32' && 'Windows only' }, async (t) => {
  const folder = path.join(base, 'bakery-long-folder');
  const site = path.join(folder, 'Site');
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(path.join(site, 'done.txt'), 'x');
  assert.equal(await resolveCwd([base], path.join(base, 'BAKERY-long-folder', 'site')), site);
  const short = shortName(folder);
  if (!short) { t.skip('this volume makes no short names'); return; }
  assert.notEqual(short, folder);
  assert.equal(await resolveCwd([base], path.join(short, 'site')), site);
  assert.equal(await resolveCwd([realPath(short)], site), site, 'a root given by its short name holds what is in it');
  assert.deepEqual(daemon(short).roots, [folder], 'the daemon\'s own roots too');
  assert.equal(checkFile(path.join(short, 'Site'), 'done.txt').exists, true, 'a task\'s file is found by either');
  fs.mkdirSync(path.join(site, 'out'));
  fs.symlinkSync(path.join(short, 'Site'), path.join(site, 'out', 'up'), 'junction');
  assert.equal(checkFile(site, 'out/up/done.txt').exists, true, 'and through a link that names the folder by its short name');
});
