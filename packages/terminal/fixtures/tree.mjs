#!/usr/bin/env node
// Test fixture: a PTY leader that leaves a process tree behind, like a claude whose MCP server or tool
// shell does not exit with it. Child "group" stays in the leader's process group and ignores SIGHUP and
// SIGTERM (only SIGKILL ends it); child "detached" runs in its own session and process group.
// usage: tree.mjs [normal|stubborn|deaf|hook|late] [marker]
//   stubborn: the leader itself ignores SIGHUP
//   deaf:     the same, but its child "group" ignores nothing
//   hook:     the leader takes 300ms after a SIGHUP, as for a SessionEnd hook, then exits with 7; its child "group" ignores nothing
//             (Windows tells the newest in a console first, and the leader only once that one has ended)
//   late:     the leader ignores SIGHUP, prints READY, and only starts its children 500ms after that SIGHUP came
//             (a stop cannot see them in its first look at the tree, nor in one right after it)
// Children carry `marker` in their command line. Everything exits on its own after 60s so a broken test cannot leak.
import { spawn } from 'node:child_process';
const mode = process.argv[2] ?? 'normal';
const marker = process.argv[3] ?? 'fleet-tree-fixture';
if (mode !== 'normal') process.on('SIGHUP', () => { if (mode === 'late') setTimeout(start, 500); else if (mode === 'hook') setTimeout(() => process.exit(7), 300); });
setTimeout(() => process.exit(0), 60000);
const linger = (ignore) => `${ignore.map((s) => `process.on('${s}',()=>{});`).join('')}setTimeout(()=>{},60000)`;
const start = () => {
  const group = spawn(process.execPath, ['-e', linger(mode === 'hook' || mode === 'deaf' ? [] : ['SIGHUP', 'SIGTERM']), `${marker}-group`], { stdio: 'ignore' });
  const detached = spawn(process.execPath, ['-e', linger(['SIGHUP']), `${marker}-detached`], { stdio: 'ignore', detached: true });
  detached.unref();
  setTimeout(() => process.stdout.write(`PIDS ${process.pid} ${group.pid} ${detached.pid}\r\n`), 200);
};
if (mode === 'late') process.stdout.write('READY\r\n'); else start();
