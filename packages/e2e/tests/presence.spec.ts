// What a computer is used for (E-11): the owner's file beside the node names a program and a memory threshold, and both reach
// the event queue from a real node that reads the real computer. A second program runs beside it and is on no list: its name
// is nowhere on the hub, on its disk or in what it answers.
import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { OutsideEventList, WholeOutsideEvent } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';

const LISTED = 'fleet-game', OTHER = 'fleet-diary';
let fleet: Fleet;
const programs: ChildProcess[] = [];

test.skip(process.platform !== 'linux', 'its programs are copies of /bin/sh');
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: [] });
  for (const name of [LISTED, OTHER]) {
    const file = path.join(fleet.dir, name);
    // A shell that waits for a line which never comes. Not `sleep`: where that is one program with many names (Ubuntu 26.04), a copy under another name ends at once.
    fs.copyFileSync('/bin/sh', file);
    programs.push(spawn(file, ['-c', 'read line'], { stdio: ['pipe', 'ignore', 'ignore'] }));
  }
});
test.afterAll(async () => {
  for (const p of programs) p.kill('SIGKILL'); // by its own handle: one that ended is not signalled
  await fleet?.stop();
});

const events = async () => (await fleet.ok<OutsideEventList>('GET', '/api/events?state=waiting')).events.filter((e) => e.source === 'presence.alpha');
const kinds = async () => (await events()).map((e) => e.kind);
/** Every file the hub keeps, as bytes. */
const onDisk = () => fs.readdirSync(path.join(fleet.dir, 'hub'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'latin1')).join('\n');

test('E-11 AC-1, AC-2: a listed program that runs, and memory that is short, are each one event of that computer; one that is not listed is named nowhere on the hub; a file that is taken away ends both', async () => {
  test.setTimeout(180_000);
  const file = path.join(fleet.dir, 'node-alpha', 'presence.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ programs: [LISTED.toUpperCase()], freeMemoryMb: 1_000_000 }));
  await fleet.startNode('alpha');
  expect(programs.map((p) => p.exitCode), 'both programs of this test run').toEqual([null, null]);
  // Told at the first reading; short for 30 s, with readings 10 s apart.
  await expect.poll(kinds, { timeout: 90_000 }).toEqual(['program.started', 'memory.low']);
  const [started, low] = await events();
  expect(started.summary).toBe(`${LISTED.toUpperCase()} started on alpha`);
  expect(low.summary).toMatch(/^Free memory on alpha is under 1000000 MB: \d+ MB left$/);

  const whole = await Promise.all([started, low].map((e) => fleet.ok<WholeOutsideEvent>('GET', `/api/events/${e.id}`)));
  expect(whole[0].payload).toMatchObject({ computer: 'alpha', program: LISTED.toUpperCase() });
  expect(whole[1].payload).toMatchObject({ computer: 'alpha', belowMb: 1_000_000 });
  const answers = JSON.stringify([whole, await fleet.state(), await fleet.ok('GET', '/api/resources'), await fleet.ok('GET', '/api/events')]);
  expect(answers).toContain(LISTED.toUpperCase());
  expect(answers.toLowerCase()).not.toContain(OTHER);
  const kept = onDisk();
  expect(kept).toContain(LISTED.toUpperCase());
  expect(kept.toLowerCase()).not.toContain(OTHER);

  fs.rmSync(file);
  await expect.poll(kinds, { timeout: 60_000 }).toEqual(['program.started', 'memory.low', 'program.stopped', 'memory.enough']);
});
