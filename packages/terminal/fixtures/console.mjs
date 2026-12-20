#!/usr/bin/env node
// Test fixture (Windows): a PTY leader that tells, in a file, how it ended.
// usage: console.mjs <file> [normal|stubborn|deaf|shared|noisy|left]
//   normal:   on SIGHUP, runs a child as a SessionEnd hook would, writes HOOK-DONE when that child exited 0, and exits
//   stubborn: notes the SIGHUP and stays
//   deaf:     as stubborn, and never reads its input
//   shared:   as normal, with a child in the same console that ignores the SIGHUP; its pid is written as CHILD <pid>
//   noisy:    as stubborn, with two grandchildren that ignore the SIGHUP and keep printing to the console
//   left:     starts the same two and exits by itself with code 7
// Everything exits on its own after 30s so a broken test cannot leak.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const [file, mode] = process.argv.slice(2);
if (mode === 'printer') {
  process.on('SIGHUP', () => {});
  process.stdout.on('error', () => {});
  setInterval(() => process.stdout.write('.'), 100);
  setTimeout(() => process.exit(0), 10000);
}
const note = (s) => fs.appendFileSync(file, `${s}\n`);
process.stdout.on('error', () => {}); // the console is gone while it exits
if (mode !== 'deaf') process.stdin.resume();
if (mode === 'noisy' || mode === 'left') {
  // Through a shell: what Node starts directly ends with it.
  for (let i = 0; i < 2; i++) spawn(`"${process.execPath}" "${fileURLToPath(import.meta.url)}" "${file}" printer`, { shell: true, stdio: 'inherit' });
  if (mode === 'left') setTimeout(() => process.exit(7), 1000);
}
if (mode === 'shared') {
  const child = spawn(process.execPath, ['-e', "process.on('SIGHUP', () => {}); setTimeout(() => {}, 30000)"], { stdio: 'ignore' });
  note(`CHILD ${child.pid}`);
}
if (mode !== 'printer') process.on('SIGHUP', () => {
  note('SIGHUP');
  if (['stubborn', 'deaf', 'noisy'].includes(mode)) return;
  spawn(process.execPath, ['-e', 'setTimeout(() => {}, 500)'], { stdio: 'ignore' }).on('exit', (code) => {
    if (code === 0) note('HOOK-DONE');
    process.exit(0);
  });
});
setTimeout(() => process.exit(0), 30000);
if (mode !== 'printer') setTimeout(() => process.stdout.write('READY\r\n'), ['shared', 'noisy', 'left'].includes(mode) ? 600 : 0); // the children are up by then
