import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Child } from './child.ts';

test('what the process a keeper runs says that this keeper cannot read is logged once, by its kind and field, and what comes after it is heard', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-keeper-child-'));
  const bin = path.join(root, 'packages', 'node', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'fleet-node.mjs'), `process.on('disconnect', () => process.exit(0));
for (const m of [{ t: 'switch', id: 1, release: 'secret' }, { t: 'switch', id: 2, release: 'secret' }, { t: 'nap', until: 'secret' }, { t: 'up' }]) process.send(m);
`);
  const lines: string[] = [];
  const child = new Child('node', null, root, process.env, (line) => lines.push(line));
  try {
    await child.waitFor('up', 30_000);
    assert.deepEqual(lines, [
      'the node sent what this version cannot read, so it is left out: switch (release)',
      'the node sent what this version cannot read, so it is left out: nap (a kind it does not know)',
    ]);
  } finally {
    await child.kill();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
