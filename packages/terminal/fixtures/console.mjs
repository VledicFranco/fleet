#!/usr/bin/env node
// Test fixture (Windows): a PTY leader that tells, in a file, how it ended.
// usage: console.mjs <file> [normal|stubborn|deaf|shared]
//   normal:   on SIGHUP, runs a child as a SessionEnd hook would, writes HOOK-DONE when that child exited 0, and exits
//   stubborn: notes the SIGHUP and stays
//   deaf:     as stubborn, and never reads its input
//   shared:   as normal, with a child in the same console that ignores the SIGHUP; its pid is written as CHILD <pid>
// Everything exits on its own after 30s so a broken test cannot leak.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const [file, mode] = process.argv.slice(2);
const note = (s) => fs.appendFileSync(file, `${s}\n`);
process.stdout.on('error', () => {}); // the console is gone while it exits
if (mode !== 'deaf') process.stdin.resume();
if (mode === 'shared') {
  const child = spawn(process.execPath, ['-e', "process.on('SIGHUP', () => {}); setTimeout(() => {}, 30000)"], { stdio: 'ignore' });
  note(`CHILD ${child.pid}`);
}
process.on('SIGHUP', () => {
  note('SIGHUP');
  if (mode === 'stubborn' || mode === 'deaf') return;
  spawn(process.execPath, ['-e', 'setTimeout(() => {}, 500)'], { stdio: 'ignore' }).on('exit', (code) => {
    if (code === 0) note('HOOK-DONE');
    process.exit(0);
  });
});
setTimeout(() => process.exit(0), 30000);
setTimeout(() => process.stdout.write('READY\r\n'), mode === 'shared' ? 500 : 0); // the child is up by then
