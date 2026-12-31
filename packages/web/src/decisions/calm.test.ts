// What the page says where no amber count stands (H-22): that no decision waits, only while every computer answers and has
// room and the hub has said all that waits. Never that nothing needs the owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { calm, NO_DECISION, wrongWith, type Computer } from './calm.ts';

const desk: Computer = { name: 'desk', online: true, full: false, notRead: false }, shed: Computer = { ...desk, name: 'shed' };
const off = (c: Computer): Computer => ({ ...c, online: false }), full = (c: Computer): Computer => ({ ...c, full: true });
/** One the last reading does not name: it has yet to report, or there is no reading. */
const unread = (c: Computer): Computer => ({ ...c, full: null });
/** One the reading just taken left out, linked for longer than a report may take. */
const late = (c: Computer): Computer => ({ ...c, full: null, notRead: true });

test('H-22 AC-4: while nothing amber waits and every computer answers and has room, the page says «No decision waits.»; while something is counted, the count says it', () => {
  assert.equal(NO_DECISION, 'No decision waits.');
  assert.equal(calm({ heard: true, tasks: true, waiting: 0, computers: [desk, shed] }), 'No decision waits.');
  assert.equal(calm({ heard: true, tasks: true, waiting: 0, computers: [] }), 'No decision waits.', 'a fleet with no computer yet has none that is away');
  assert.deepEqual([calm({ heard: true, tasks: true, waiting: 1, computers: [desk] }), calm({ heard: true, tasks: true, waiting: 3, computers: [off(shed)] })], [null, null]);
});

test('H-22 AC-5: a computer that is offline or full is named there, and «no decision» is not said of a fleet with one', () => {
  const says = (...computers: Computer[]) => calm({ heard: true, tasks: true, waiting: 0, computers });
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

test('H-22 AC-4, AC-5: that a computer is offline is the hub\'s own word; that one is full waits for a reading that names it, and that no decision waits for the tasks and for a reading that names every computer that answers', () => {
  const says = (tasks: boolean, ...computers: Computer[]) => calm({ heard: true, tasks, waiting: 0, computers });
  assert.deepEqual([says(true, unread(desk), off(shed)), says(false, desk, off(shed)), says(false, off(unread(shed)))], ['Offline: shed.', 'Offline: shed.', 'Offline: shed.']);
  assert.deepEqual([says(false, full(desk)), says(false, desk), says(true, unread(desk))], ['Full: desk.', null, null]);
  // A reading that names one computer says nothing of the other: it has yet to report since the hub started, and may be full.
  assert.deepEqual([says(true, desk, unread(shed)), says(true, unread(desk), unread(shed)), says(true, full(desk), unread(shed))], [null, null, 'Full: desk.']);
  assert.equal(says(true, desk, off(unread(shed))), 'Offline: shed.', 'one that does not answer is named, read or not');
  assert.equal(says(true, desk, shed), 'No decision waits.');
});

test('H-22 AC-5: a computer that answers and that the reading left out, linked for longer than a report may take, is named as not read, after the full ones and those that are offline; one the reading names, or that does not answer, is not', () => {
  const says = (tasks: boolean, ...computers: Computer[]) => calm({ heard: true, tasks, waiting: 0, computers });
  assert.deepEqual([says(true, desk, late(shed)), says(false, desk, late(shed)), says(true, desk, unread(shed))], ['Not read: shed.', 'Not read: shed.', null], 'it waits for a reading, not for the tasks, and is not said before the link is known that long');
  assert.equal(says(true, late(shed), off({ ...desk, name: 'attic' }), full(desk)), 'Full: desk. Offline: attic. Not read: shed.');
  assert.equal(says(true, late(desk), late(shed), late({ ...desk, name: 'barn' })), 'Not read: desk and 2 more.');
  assert.equal(says(true, desk, { ...shed, notRead: true }), 'No decision waits.', 'the reading names it now: what was so a moment before is not said');
  assert.equal(says(true, desk, off(late(shed))), 'Offline: shed.', 'one that does not answer is offline, and nothing else');
  assert.equal(calm({ heard: false, tasks: true, waiting: 0, computers: [late(shed)] }), null);
  assert.equal(calm({ heard: true, tasks: true, waiting: 1, computers: [late(shed)] }), null, 'the count says what waits');
  const is = wrongWith([late(shed), off({ ...desk, name: 'attic' }), full(desk), { ...desk, name: 'barn' }]);
  assert.deepEqual([is.full, is.offline, is.unread].map((of) => of.map((c) => c.name)), [['desk'], ['attic'], ['shed']], 'the tap goes through them in the line\'s order');
});

test('H-22 AC-6: while the hub is away or has not yet said what waits, the page claims nothing', () => {
  for (const computers of [[desk], [off(shed)], [full(desk)], []]) assert.equal(calm({ heard: false, tasks: true, waiting: 0, computers }), null);
  assert.equal(calm({ heard: false, tasks: true, waiting: 2, computers: [desk] }), null);
});

test('H-22: the page never says «Nothing needs you»: Fleet cannot know that', () => {
  const src = path.join(import.meta.dirname, '..');
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.ts$/.test(f));
  assert.ok(files.length > 100, `${files.length} files of the page were read`);
  assert.deepEqual(files.filter((f) => /nothing needs you/i.test(readFileSync(path.join(src, f), 'utf8'))), []);
});
