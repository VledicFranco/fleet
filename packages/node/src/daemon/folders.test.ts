// Where a session may run and how its folder is written (workdirs/cwd.ts), as the daemon and its done-check use it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { realPath } from '../util.ts';
import { resolveCwd } from '../workdirs/index.ts';
import { checkFile } from './check.ts';
import { Daemon } from './daemon.ts';

const base = realPath(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-folders-')));
test.after(() => fs.rmSync(base, { recursive: true, force: true }));

test('a session runs in an existing folder inside a root, its links followed, and nowhere else', () => {
  const [root, outside] = ['root', 'outside'].map((d) => path.join(base, d));
  for (const d of [path.join(root, 'app'), outside]) fs.mkdirSync(d, { recursive: true });
  fs.symlinkSync(path.join(root, 'app'), path.join(root, 'link'), 'junction');
  fs.symlinkSync(outside, path.join(root, 'out'), 'junction');
  assert.equal(resolveCwd([root], path.join(root, 'app')), path.join(root, 'app'));
  assert.equal(resolveCwd([root], path.join(root, 'link')), path.join(root, 'app'));
  assert.throws(() => resolveCwd([root], path.join(root, 'out')), /outside the allowed roots/);
  assert.throws(() => resolveCwd([root], path.join(root, 'none')), /does not exist/);
});

/** The short name Windows gave a folder (`BAKERY~1`), in its full path; null: none (a volume may be set not to make them). */
function shortName(folder: string): string | null {
  const said = spawnSync('cmd.exe', ['/d', '/c', `for %I in ("${folder}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true }).stdout.trim();
  return /~\d/.test(path.basename(said)) ? path.join(path.dirname(folder), path.basename(said)) : null;
}

test('on Windows a folder has one spelling: its short name and other letters are its full name as it is on the disk', { skip: process.platform !== 'win32' && 'Windows only' }, (t) => {
  const folder = path.join(base, 'bakery-long-folder');
  const site = path.join(folder, 'Site');
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(path.join(site, 'done.txt'), 'x');
  assert.equal(resolveCwd([base], path.join(base, 'BAKERY-long-folder', 'site')), site);
  const short = shortName(folder);
  if (!short) { t.skip('this volume makes no short names'); return; }
  assert.notEqual(short, folder);
  assert.equal(resolveCwd([base], path.join(short, 'site')), site);
  assert.equal(resolveCwd([realPath(short)], site), site, 'a root given by its short name holds what is in it');
  const { roots } = new Daemon({ name: 'pc', dataDir: path.join(base, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 't', roots: [short], claudeBin: 'claude', maxSessions: 1, version: '0' });
  assert.deepEqual(roots, [folder], 'the daemon\'s own roots too');
  assert.equal(checkFile(path.join(short, 'Site'), 'done.txt').exists, true, 'a task\'s file is found by either');
  fs.mkdirSync(path.join(site, 'out'));
  fs.symlinkSync(path.join(short, 'Site'), path.join(site, 'out', 'up'), 'junction');
  assert.equal(checkFile(site, 'out/up/done.txt').exists, true, 'and through a link that names the folder by its short name');
});
