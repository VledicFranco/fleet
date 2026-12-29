// Pictures by the path of their file, pasted: `[Image #1]` in the prompt box once each was read, in a real PTY.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hooksFor, MAIN, seed, settingsFor, start, tmp, waitHook } from './pty.testkit.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]), JPG = Buffer.from([0xff, 0xd8, 0xff, 1]);

test('the paths of two pictures in one paste stand in the box as two images, and words pasted behind go in with them; a path of nothing stays words, and is lost beside a picture', async () => {
  const configDir = tmp('fc-pics-'), cwd = tmp('fc-picscwd-');
  seed(configDir, cwd);
  const one = path.join(cwd, 'one.png'), two = path.join(cwd, 'two.jpg'), none = path.join(cwd, 'none.png');
  fs.writeFileSync(one, PNG); fs.writeFileSync(two, JPG);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('pics'))] });
  try {
    await s.waitFor(MAIN);
    s.p.write(`\x1b[200~${one}\n${two}\x1b[201~`);
    await s.waitFor(/^❯\s\[Image #1\] \[Image #2\]\s*$/m);
    await s.type('\x1b[200~\nlook\x1b[201~');
    await s.type('\r');
    await waitHook('pics', 'Stop');
    assert.equal(hooksFor('pics', 'UserPromptSubmit')[0].body.prompt, '[Image #1] [Image #2] \nlook');
    assert.equal(hooksFor('pics', 'Stop')[0].body.last_assistant_message, 'Saw image/png of 11 bytes, image/jpeg of 4 bytes. Echo: look');
    s.p.write(`\x1b[200~${none}\x1b[201~`);
    await s.waitFor(/^❯\s.*none\.png\s*$/m);
    await s.type('\x1b');
    s.p.write(`\x1b[200~${none}\n${one}\x1b[201~`);
    await s.waitFor(/^❯\s\[Image #3\]\s*$/m);
  } finally { await s.kill(); }
});

test('while it reads them it says «Pasting…» under an empty box, and a Ctrl-C calls no reading off: they stand there all the same', async () => {
  const configDir = tmp('fc-slow-'), cwd = tmp('fc-slowcwd-');
  seed(configDir, cwd);
  const one = path.join(cwd, 'one.png');
  fs.writeFileSync(one, PNG);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('slow'))], env: { FAKE_CLAUDE_READ_MS: '1500' } });
  try {
    await s.waitFor(MAIN);
    s.p.write(`\x1b[200~${one}\x1b[201~`);
    await s.waitFor(/^ {2}Pasting…\s*$/m);
    s.p.write('\x03');
    await s.waitFor(/^❯\s\[Image #1\]\s*$/m);
    s.p.write('\x03');
    await s.waitFor(/^❯ Try|^❯\s*$/m);
  } finally { await s.kill(); }
});
