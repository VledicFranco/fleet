import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listWorkdirItems } from './workdirs.ts';

function tree(): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-wd-')));
  for (const d of ['old-repo/.git', 'new-repo/.git', 'plain', 'group/nested-repo/.git', 'node_modules/x', '.hidden/y']) fs.mkdirSync(path.join(root, d), { recursive: true });
  const past = new Date(Date.now() - 86_400_000);
  fs.utimesSync(path.join(root, 'old-repo', '.git'), past, past);
  return root;
}

test('roots first, then git repos by most recent activity, then plain folders; junk is skipped', () => {
  const root = tree();
  const items = listWorkdirItems([root]);
  const names = items.map((d) => d.name);
  assert.equal(items[0].path, root);
  assert.equal(items[0].root, true);
  assert.ok(names.indexOf('new-repo') < names.indexOf('old-repo'), 'recent repo before old repo');
  assert.ok(names.indexOf('old-repo') < names.indexOf('plain'), 'git repos before plain folders');
  assert.equal(items.find((d) => d.name === 'nested-repo')?.parent, 'group');
  assert.equal(items.find((d) => d.name === 'new-repo')?.parent, '');
  assert.ok(!names.includes('node_modules') && !names.includes('.hidden') && !names.includes('x'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('a query ranks name matches first and respects the limit', () => {
  const root = tree();
  const hits = listWorkdirItems([root], 'repo').map((d) => d.name);
  assert.deepEqual([...hits].sort(), ['nested-repo', 'new-repo', 'old-repo']);
  assert.deepEqual(listWorkdirItems([root], 'nested').map((d) => d.name), ['nested-repo']);
  assert.equal(listWorkdirItems([root], '', 2).length, 2);
  fs.rmSync(root, { recursive: true, force: true });
});
