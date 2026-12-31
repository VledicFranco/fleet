// The owner's file of what a computer is used for (E-11): a mistake is told by its line to the hub and by a fixed reason to this
// computer's log, and neither quotes the file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPresence } from './file.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-presence-file-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const file = path.join(dir, 'presence.json');
const read = (text: string | Buffer) => { fs.writeFileSync(file, text); return readPresence(file); };

test('E-11 AC-6: presence.example.json is a file the node takes; none at all is no mistake', () => {
  assert.deepEqual(readPresence(fileURLToPath(new URL('../../presence.example.json', import.meta.url))), { file: { programs: ['game.exe', 'video-call.exe'], freeMemoryMb: 3000 } });
  assert.deepEqual(readPresence(path.join(dir, 'none', 'presence.json')), { file: null });
  assert.deepEqual(read('\uFEFF{"programs": ["game.exe"]}'), { file: { programs: ['game.exe'] } }, 'saved by a Windows editor');
});

test('E-11 AC-6: each mistake has its line and a reason, and nothing planted in the file is in either', () => {
  const cases: Array<[string, string | Buffer, number | null, RegExp]> = [
    ['a folder in a name', '{\n "programs": [\n  "fine.exe",\n  "C:\\\\SECRET\\\\game.exe"]}', 4, /^presence\.json:4: programs\[1\]: a program is written by its file's name alone, such as game\.exe, without its folder$/],
    ['a key nobody knows', '{\n "SECRET": 1,\n "programs": "SECRET"}', 2, /^presence\.json:2: there is a key here that Fleet does not know \(and 1 more\)$/],
    ['no JSON', '{\n "programs": [SECRET]}', 2, /^presence\.json:2: a value is missing/],
    ['cut short', '{"programs": [\n', 1, /^presence\.json:1: the file ends here/],
    ['UTF-16', Buffer.from('\uFEFF{"programs": ["SECRET"]}', 'utf16le'), 1, /^presence\.json:1: this is not UTF-8 text/],
  ];
  for (const [what, text, line, why] of cases) {
    const got = read(text);
    assert.deepEqual([got.file, got.mistake], [null, { line }], what);
    assert.match(got.why!, why, what);
    assert.doesNotMatch(JSON.stringify(got), /SECRET/, what);
  }
  const folder = path.join(dir, 'a-folder', 'presence.json');
  fs.mkdirSync(folder, { recursive: true });
  const got = readPresence(folder);
  assert.deepEqual([got.file, got.mistake], [null, { line: null }]);
  assert.match(got.why!, /^presence\.json cannot be read \([A-Z]+\)$/);
});
