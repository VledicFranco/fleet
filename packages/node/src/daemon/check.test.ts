import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkFile } from './check.ts';

test('checkFile: finds files under the folder, reads for words, and never looks outside it', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-check-'));
  try {
    const root = path.join(base, 'work');
    fs.mkdirSync(path.join(root, 'out'), { recursive: true });
    fs.writeFileSync(path.join(root, 'out', 'report.md'), '# Report\nall tests pass\n');
    fs.writeFileSync(path.join(base, 'secret.txt'), 'outside');
    assert.deepEqual(checkFile(root, 'out/report.md'), { exists: true, bytes: 24, contains: null, fresh: null, refused: null });
    assert.equal(checkFile(root, 'out/report.md', 'all tests pass').contains, true);
    assert.equal(checkFile(root, 'out/report.md', 'FAIL').contains, false);
    assert.deepEqual(checkFile(root, 'out/missing.md'), { exists: false, bytes: null, contains: null, fresh: null, refused: null });
    fs.writeFileSync(path.join(root, '..notes.md'), 'x');
    assert.equal(checkFile(root, '..notes.md').exists, true, 'a name that starts with two dots is still inside');
    assert.equal(checkFile(root, 'out/report.md', undefined, new Date(Date.now() - 60_000).toISOString()).fresh, true);
    assert.equal(checkFile(root, 'out/report.md', undefined, new Date(Date.now() + 60_000).toISOString()).fresh, false, 'older than the task: not fresh');
    assert.equal(checkFile(root, '../secret.txt').refused, 'outside_folder');
    assert.equal(checkFile(root, 'out/../../secret.txt').refused, 'outside_folder');
    assert.equal(checkFile(root, path.join(base, 'secret.txt')).refused, 'absolute_path');
    assert.equal(checkFile(root, 'C:/x').refused, 'absolute_path');
    assert.equal(checkFile(root, 'out').refused, 'not_a_file');
    assert.equal(checkFile(path.join(base, 'nope'), 'a').refused, 'no_folder');
    let linked = true;
    try { fs.symlinkSync(path.join(base, 'secret.txt'), path.join(root, 'link.txt')); } catch { linked = false; } // Windows may forbid
    if (linked) assert.equal(checkFile(root, 'link.txt').refused, 'outside_folder', 'a symlink out is refused');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('workdirs.resolve answers the folder as a spawn would resolve it, and asked for it (N-7) the repository a worktree from there is made in', async () => {
  const { dispatchRpc } = await import('./rpc.ts');
  const seen: string[] = [];
  const target = {
    resolveFolder: (c: string) => { seen.push(c); return '/real/app'; },
    repositoryOf: async (c: string) => { seen.push(`repo of ${c}`); if (c !== '/real/app') throw new Error('no worktree for it'); return '/real'; },
  } as unknown as Parameters<typeof dispatchRpc>[0];
  assert.deepEqual(await dispatchRpc(target, 'workdirs.resolve', { cwd: '/link/app' }), { cwd: '/real/app' });
  assert.deepEqual(seen, ['/link/app'], 'not asked for it: no git runs');
  assert.deepEqual(await dispatchRpc(target, 'workdirs.resolve', { cwd: '/link/app', repository: true }), { cwd: '/real/app', repository: '/real' });
  assert.deepEqual(seen.slice(1), ['/link/app', 'repo of /real/app'], 'of the folder as resolved');
});
