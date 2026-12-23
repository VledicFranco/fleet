#!/usr/bin/env node
// Test fixture, for Windows: terminals that are stopped together and whose processes then all end in one moment, as SessionEnd hooks of
// different lengths can make them. Two ends in one moment could crash the process that holds the terminals (winnative.ts), so a test
// starts this one for it. It prints what every stop answered, once a round, and exits with 0.
// usage (with tsx): together.mjs <terminals> <rounds>
import { nodePtySpawner, stopPty } from '../src/index.ts';
const [many, rounds] = process.argv.slice(2).map(Number);
/** Told to hang up, it ends at the time `at`, to the millisecond. It exits on its own after 60 s, so a broken test cannot leak. */
const leader = (at) => `process.on('SIGHUP',()=>setTimeout(()=>{while(Date.now()<${at});process.reallyExit(7)},Math.max(0,${at}-30-Date.now())));setTimeout(()=>{},60000);console.log('READY')`;
for (let r = 0; r < rounds; r++) {
  const at = Date.now() + 2500;
  const all = await Promise.all(Array.from({ length: many }, () => new Promise((ready) => {
    const p = nodePtySpawner({ file: process.execPath, args: ['-e', leader(at)], cwd: process.cwd(), env: process.env, cols: 80, rows: 10 });
    p.onData((d) => { if (d.includes('READY')) ready(p); });
  })));
  console.log(JSON.stringify((await Promise.all(all.map((p) => stopPty(p)))).map((e) => e?.exitCode ?? null)));
}
process.exit(0);
