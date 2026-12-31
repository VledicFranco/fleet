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
  assert.equal(calm({ heard: true, tasks: true, read: true, waiting: 0, computers: [desk, shed] }), 'No decision waits.');
  assert.equal(calm({ heard: true, tasks: true, read: true, waiting: 0, computers: [] }), 'No decision waits.', 'a fleet with no computer yet has none that is away');
  assert.deepEqual([calm({ heard: true, tasks: true, read: true, waiting: 1, computers: [desk] }), calm({ heard: true, tasks: true, read: true, waiting: 3, computers: [off(shed)] })], [null, null]);
});

test('H-22 AC-5: a computer that is offline or full is named there, and «no decision» is not said of a fleet with one', () => {
  const says = (...computers: Computer[]) => calm({ heard: true, tasks: true, read: true, waiting: 0, computers });
  assert.equal(says(desk, off(shed)), 'Offline: shed.');
  assert.equal(says(full(desk), shed), 'Full: desk.');
  assert.equal(says(off({ ...desk, name: 'attic' }), off(shed)), 'Offline: attic and shed.');
  assert.equal(says(off({ ...desk, name: 'attic' }), off(shed), off(desk)), 'Offline: attic and 2 more.');
  // What is wrong stands before the names, and the full ones, which wait for the owner, first: a line that a phone cuts loses the end of a name, never those.
  assert.equal(says(off(shed), full(desk)), 'Full: desk. Offline: shed.');
  assert.equal(says(off({ ...desk, name: 'attic' }), off(shed), full(desk)), 'Full: desk. Offline: attic and shed.');
  for (const one of [says(off({ ...desk, name: 'kitchen-laptop' })), says(full(desk)), says(off(shed), full(desk))]) assert.match(one!, /^(Full|Offline): /, one!);
  assert.equal(says(off(full(desk))), 'Offline: desk.', 'what one that does not answer last said of its room is old');
  for (const one of [says(desk, off(shed)), says(full(desk)), says(full(desk), off(shed))]) assert.ok(!one!.includes('No decision'), one!);
});

test('H-22 AC-4, AC-5: that a computer is offline is the hub\'s own word; that one is full waits for a reading, and that no decision waits for a reading and for the tasks', () => {
  const says = (o: { tasks?: boolean; read?: boolean }, ...computers: Computer[]) => calm({ heard: true, tasks: true, read: true, waiting: 0, ...o, computers });
  assert.deepEqual([says({ read: false }, desk, off(shed)), says({ tasks: false }, desk, off(shed)), says({ tasks: false, read: false }, off(shed))], ['Offline: shed.', 'Offline: shed.', 'Offline: shed.']);
  assert.deepEqual([says({ read: false }, full(desk)), says({ read: false }, full(desk), off(shed))], [null, 'Offline: shed.'], 'what an older reading said of its room is not said');
  assert.deepEqual([says({ tasks: false }, full(desk)), says({ tasks: false }, desk), says({ read: false }, desk)], ['Full: desk.', null, null]);
});

test('H-22 AC-6: while the hub is away or has not yet said what waits, the page claims nothing', () => {
  for (const computers of [[desk], [off(shed)], [full(desk)], []]) assert.equal(calm({ heard: false, tasks: true, read: true, waiting: 0, computers }), null);
  assert.equal(calm({ heard: false, tasks: true, read: true, waiting: 2, computers: [desk] }), null);
});

test('H-22: the page never says «Nothing needs you»: Fleet cannot know that', () => {
  const src = path.join(import.meta.dirname, '..');
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.ts$/.test(f));
  assert.ok(files.length > 100, `${files.length} files of the page were read`);
  assert.deepEqual(files.filter((f) => /nothing needs you/i.test(readFileSync(path.join(src, f), 'utf8'))), []);
});
