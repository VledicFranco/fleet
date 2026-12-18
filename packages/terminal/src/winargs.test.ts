import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { quoteWindowsArg, windowsCommandLine } from './winargs.ts';
import { ptyArgs } from './pty.ts';

/** The C runtime's split of a command line (CommandLineToArgvW, 2008+ rules), for the part after the program. */
function splitWindows(s: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    while (s[i] === ' ' || s[i] === '\t') i++;
    if (i >= s.length) break;
    let cur = '';
    let quoted = false;
    while (i < s.length && (quoted || (s[i] !== ' ' && s[i] !== '\t'))) {
      if (s[i] === '\\') {
        let n = 0;
        while (s[i] === '\\') { n++; i++; }
        if (s[i] === '"') {
          cur += '\\'.repeat(Math.floor(n / 2));
          if (n % 2 === 1) { cur += '"'; i++; }
        } else cur += '\\'.repeat(n);
        continue;
      }
      if (s[i] === '"') {
        if (quoted && s[i + 1] === '"') { cur += '"'; i += 2; continue; }
        quoted = !quoted;
        i++;
        continue;
      }
      cur += s[i++];
    }
    out.push(cur);
  }
  return out;
}

// Names that broke node-pty's quoting or are easy to get wrong.
const NASTY = [
  '" --dangerously-skip-permissions "',
  '" --settings C:\\x\\evil.json "',
  'a "b" & calc',
  'ends with a backslash\\',
  'two\\\\',
  'C:\\Program Files\\x\\',
  '\\"',
  '%PATH% ^ | < > !',
  '',
  'line one\nline two',
  'tab\there',
  'plain',
];

test('every argument comes back exactly, as one argument (no flag can be smuggled in a session name)', () => {
  const args = ['-n', ...NASTY, '--settings', 's.json'];
  assert.deepEqual(splitWindows(windowsCommandLine(args)), args);
  for (const a of NASTY) assert.deepEqual(splitWindows(quoteWindowsArg(a)), [a], JSON.stringify(a));
});

test('the PTY spawner hands node-pty our command line on Windows, and the argument list elsewhere', () => {
  const args = ['-n', '" --dangerously-skip-permissions "'];
  assert.equal(ptyArgs(args, 'win32'), windowsCommandLine(args));
  assert.deepEqual(ptyArgs(args, 'linux'), args);
  assert.deepEqual(ptyArgs(args, 'darwin'), args);
  assert.deepEqual(ptyArgs([], 'win32'), [], 'no arguments: node-pty quotes a program path with spaces itself');
});

test('a NUL cannot be passed (it would cut the command line short)', () => {
  assert.throws(() => quoteWindowsArg('a\0--flag'), /NUL/);
});

test('on Windows, a real process started through the PTY sees the same arguments', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  // Run in a child that exits on its own (after the PTY's process ends, ConPTY's handles keep the event loop alive),
  // with no pipes (ConPTY's helper inherits them and holds them open): the screen comes back in a file.
  const nasty = NASTY.filter((a) => !a.includes('\n'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-winargs-'));
  const outFile = path.join(dir, 'screen.txt');
  const script = `
    import fs from 'node:fs';
    import { nodePtySpawner } from ${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, 'pty.ts')).href)};
    const args = ['-e', 'process.stdout.write("ARGV:" + JSON.stringify(process.argv.slice(1)) + "\\\\n")', ...${JSON.stringify(nasty)}];
    const p = nodePtySpawner({ file: process.execPath, args, cwd: process.cwd(), env: { ...process.env }, cols: 4000, rows: 10 });
    let out = '';
    p.onData((d) => { out += d; });
    p.onExit(() => setTimeout(() => { fs.writeFileSync(${JSON.stringify(outFile)}, out); process.exit(0); }, 300));
    setTimeout(() => process.exit(2), 20000);`;
  try {
    // A script file, not `-e`: node-pty's Windows helpers never start under an eval parent (seen: it hangs in spawn).
    const file = path.join(dir, 'child.mjs');
    fs.writeFileSync(file, script);
    const r = spawnSync(process.execPath, ['--import', 'tsx', file], { stdio: 'ignore', timeout: 40_000 });
    assert.equal(r.status, 0, 'the PTY child did not finish');
    const screen = fs.readFileSync(outFile, 'utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
    const line = /ARGV:(.*?)\r?\n/.exec(screen)?.[1];
    assert.ok(line, screen);
    assert.deepEqual(JSON.parse(line), nasty);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
