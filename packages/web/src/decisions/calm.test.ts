// What the page says where no amber count stands (H-22): that no decision waits, only while every computer answers and has
// room and the hub has said all that waits. Never that nothing needs the owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { calm, NO_DECISION, type Computer } from './calm.ts';

const desk: Computer = { name: 'desk', online: true, full: false }, shed: Computer = { name: 'shed', online: true, full: false };
const off = (c: Computer): Computer => ({ ...c, online: false }), full = (c: Computer): Computer => ({ ...c, full: true });

test('H-22 AC-4: while nothing amber waits and every computer answers and has room, the page says «No decision waits.»; while something is counted, the count says it', () => {
  assert.equal(NO_DECISION, 'No decision waits.');
  assert.equal(calm({ heard: true, waiting: 0, computers: [desk, shed] }), 'No decision waits.');
  assert.equal(calm({ heard: true, waiting: 0, computers: [] }), 'No decision waits.', 'a fleet with no computer yet has none that is away');
  assert.deepEqual([calm({ heard: true, waiting: 1, computers: [desk] }), calm({ heard: true, waiting: 3, computers: [off(shed)] })], [null, null]);
});

test('H-22 AC-5: a computer that is offline or full is named there, and «no decision» is not said of a fleet with one', () => {
  const says = (...computers: Computer[]) => calm({ heard: true, waiting: 0, computers });
  assert.equal(says(desk, off(shed)), 'shed is offline.');
  assert.equal(says(full(desk), shed), 'desk is full.');
  assert.equal(says(off({ ...desk, name: 'attic' }), off(shed)), 'attic and shed are offline.');
  assert.equal(says(off({ ...desk, name: 'attic' }), off(shed), off(desk)), 'attic and 2 more are offline.');
  assert.equal(says(full(desk), off(shed)), 'shed is offline, desk is full.');
  assert.equal(says(off(full(desk))), 'desk is offline.', 'what one that does not answer last said of its room is old');
  for (const one of [says(desk, off(shed)), says(full(desk)), says(full(desk), off(shed))]) assert.ok(!one!.includes('No decision'), one!);
});

test('H-22 AC-6: while the hub is away or has not yet said what waits, the page claims nothing', () => {
  for (const computers of [[desk], [off(shed)], [full(desk)], []]) assert.equal(calm({ heard: false, waiting: 0, computers }), null);
  assert.equal(calm({ heard: false, waiting: 2, computers: [desk] }), null);
});

test('H-22: the page never says «Nothing needs you»: Fleet cannot know that', () => {
  const src = path.join(import.meta.dirname, '..');
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.ts$/.test(f));
  assert.ok(files.length > 100, `${files.length} files of the page were read`);
  assert.deepEqual(files.filter((f) => /nothing needs you/i.test(readFileSync(path.join(src, f), 'utf8'))), []);
});
