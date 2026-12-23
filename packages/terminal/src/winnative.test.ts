// N-14: a copy of node-pty's native part for each terminal on Windows. Real terminals there, in a process of their own, since what is looked for
// ends the process that holds them; on every system the rules of who gets which copy, and that node-pty's own code goes through them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyOf, nativeForEach, oneEach, type Native } from './winnative.ts';

const require = createRequire(import.meta.url);

test('N-14 AC-1: on Windows eight stopped together whose processes end in one moment have all ended, each is told so, and the process that held them goes on', { skip: process.platform !== 'win32' && 'Windows only', timeout: 120_000 }, async () => {
  const rounds = 8;
  const holds = fork(fileURLToPath(new URL('../fixtures/together.mjs', import.meta.url)), ['8', `${rounds}`], { silent: true, execArgv: ['--import', 'tsx'] });
  let out = '';
  for (const s of [holds.stdout!, holds.stderr!]) s.on('data', (d: Buffer) => { out += d; });
  const code = await new Promise((r) => { holds.on('close', (c, signal) => r(c ?? signal)); });
  assert.deepEqual([code, out.trim().split(/\r?\n/)], [0, Array(rounds).fill('[7,7,7,7,7,7,7,7]')]);
});

/** Copies that are played: `asked` is what each was asked for, `ended` are the processes that can end. */
function played() {
  const asked: string[] = [], ended: Array<() => void> = [], made: number[] = [];
  const copies: Native[] = [];
  const copy = (n: number) => copies[n] ??= (() => {
    made.push(n);
    let count = 0;
    const say = (what: string) => (pty: number, ...a: unknown[]) => { asked.push(`${n}: ${what} ${pty} ${a.join(' ')}`.trim()); };
    return {
      startProcess: () => ({ pty: ++count, conin: 'in' }), resize: say('resize'), clear: say('clear'), kill: say('kill'),
      connect(pty, line, _cwd, _env, _dll, told) { if (line === 'no such program') throw new Error('Cannot create process'); ended.push(() => told(pty)); return { pid: 100 + ended.length }; },
    } satisfies Native;
  })();
  const each = oneEach(copy);
  const start = (line = 'x', told = (_: number) => {}) => { const { pty } = each.startProcess(); each.connect(pty, line, '', [], false, told); return pty; };
  return { each, start, asked, ended, made };
}

test('no two terminals whose processes run share a copy; one is free again once its process has ended, or was never started', () => {
  const w = played(), codes: number[] = [];
  const [a, b, c] = [w.start('x', (code) => codes.push(code)), w.start(), w.start()];
  assert.equal(new Set([a, b, c]).size, 3, 'each has a number of its own, though each copy counts from 1');
  for (const id of [c, a, b]) w.each.resize(id, 90, 20, false);
  assert.deepEqual(w.asked.splice(0), ['2: resize 1 90 20 false', '0: resize 1 90 20 false', '1: resize 1 90 20 false']);
  w.ended[0]();
  assert.deepEqual(codes, [1], 'node-pty is told');
  const d = w.start();
  w.each.kill(a, false); // it ended: what it had is the next one's now
  w.each.kill(d, false);
  assert.deepEqual(w.asked.splice(0), ['0: kill 2 false'], 'the first free one, and only its own terminal');
  assert.throws(() => w.start('no such program'), /Cannot create process/);
  const e = w.start();
  w.each.clear(e, false);
  assert.deepEqual([w.asked, w.made], [['3: clear 2 false'], [0, 1, 2, 3]]);
});

test('node-pty\'s own Windows code takes its native part from there, and nothing else is changed', (t) => {
  const utils = require('node-pty/lib/utils.js') as { loadNativeModule: (name: string) => unknown };
  const module = { startProcess: () => { throw new Error('asked the first copy'); } };
  t.mock.method(utils, 'loadNativeModule', (name: string) => ({ dir: '../here/', module: name === 'conpty' ? module : name }));
  t.mock.method(os, 'release', () => '10.0.26100'); // it asks which Windows this is before it loads anything
  nativeForEach();
  assert.deepEqual(utils.loadNativeModule('pty'), { dir: '../here/', module: 'pty' });
  assert.notEqual((utils.loadNativeModule('conpty') as { module: object }).module, module, 'never its own, which all would share');
  const { WindowsPtyAgent } = require('node-pty/lib/windowsPtyAgent.js') as { WindowsPtyAgent: new (...a: unknown[]) => unknown };
  assert.throws(() => new WindowsPtyAgent('x', [], [], '.', 80, 24, false, true), /^Error: asked the first copy$/);
});

test('the copy that is loaded is the very file that was compared, by its whole path, never one of that name that node-pty would find elsewhere first', (t) => {
  const utils = require('node-pty/lib/utils.js') as { loadNativeModule: (name: string) => { module: Native } };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-native-')), file = path.join(dir, 'conpty.node'), asked: string[] = [];
  const module = { startProcess: () => ({ pty: 1 }) };
  // As where node-pty has the original in `dir`, and one of the copy's name in a folder it looks in before that.
  t.mock.method(utils, 'loadNativeModule', (name: string) => { asked.push(name); return { dir: path.relative(path.dirname(require.resolve('node-pty/lib/utils.js')), dir), module }; });
  try {
    fs.writeFileSync(file, 'no library');
    nativeForEach();
    const each = utils.loadNativeModule('conpty').module;
    each.startProcess();
    // Nothing that can be loaded: the system refuses it by the path it was asked for.
    assert.throws(() => each.startProcess(), (e: Error) => e.message.includes(path.join(dir, 'conpty.1.node')));
    assert.deepEqual(asked, ['conpty'], 'node-pty is asked for its own alone');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a copy is made beside the file once, and anew where it is not the same: an older version\'s, or half of one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-native-')), file = path.join(dir, 'conpty.node');
  const files = () => fs.readdirSync(dir).sort();
  try {
    fs.writeFileSync(file, 'the library');
    assert.deepEqual([copyOf(file, 0), files()], [file, ['conpty.node']], 'the first is the file itself');
    const copy = copyOf(file, 1), made = fs.statSync(copy).mtimeMs;
    assert.deepEqual([copy, files(), fs.readFileSync(copy, 'utf8')], [path.join(dir, 'conpty.1.node'), ['conpty.1.node', 'conpty.node'], 'the library']);
    assert.deepEqual([copyOf(file, 1), fs.statSync(copy).mtimeMs], [copy, made]);
    fs.writeFileSync(copy, 'the lib');
    assert.deepEqual([fs.readFileSync(copyOf(file, 1), 'utf8'), files()], ['the library', ['conpty.1.node', 'conpty.node']]);
    fs.rmSync(copy);
    fs.mkdirSync(path.join(copy, 'in the way'), { recursive: true });
    assert.throws(() => copyOf(file, 1), 'said, and never one shared without a word');
    assert.deepEqual(files(), ['conpty.1.node', 'conpty.node'], 'nothing half made is left');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
