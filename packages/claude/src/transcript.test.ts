// What Fleet reads off a transcript's name, and off what a resume printed as it ended: both decide which conversation a session goes on in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { resumeRefused } from './launch.ts';
import { conversationId, projectFolder, transcriptPath } from './transcript.ts';

const ID = '3f2b8c1e-0a4d-4e6f-9b7a-5c1d2e3f4a5b';

test('a transcript names its conversation by a plain session id; no flag, path, other form or value is one', () => {
  assert.equal(conversationId(transcriptPath(path.join('home', 'acc'), '/w', ID)), ID);
  for (const not of [ID, `/p/${ID}`, `/p/${ID.toUpperCase()}.jsonl`, `/p/--resume.jsonl`, `/p/${ID} -p.jsonl`, `/p/${ID}.jsonl.jsonl`, `/p/${ID}\n.jsonl`, `/p/${ID}.jsonl/`, '', '.jsonl', null, undefined, 7, [ID]]) assert.equal(conversationId(not), null, JSON.stringify(not));
});

test('a transcript is one of an account\'s own where it lies in one of the project folders there, not beside, above or below them', () => {
  const dir = path.resolve('acc'), own = transcriptPath(dir, '/w', ID);
  assert.equal(projectFolder(dir, own), path.dirname(own));
  for (const other of [transcriptPath(path.resolve('acc2'), '/w', ID), path.join(dir, `${ID}.jsonl`), path.join(dir, 'projects', `${ID}.jsonl`), path.join(path.dirname(own), 'deeper', `${ID}.jsonl`), `${path.dirname(own)}/../../../x/${ID}.jsonl`]) assert.equal(projectFolder(dir, other), null, other);
});

test('why a resume ended: the conversation runs in the background, or there is none; any other words say neither', () => {
  const background = [`Session ${ID} is running in the background. Open it with: claude attach 3f2b8c1e`, 'This session is running in the background.\r\nFind it in claude agents',
    `Session ${ID} is currently running as a background agent (bg). Use \`claude agents\` to find and attach to it, or add --fork-session to branch off a copy.`]; // (the last: 2.1.177)
  const none = `No conversation found with session ID: ${ID}`;
  // As a terminal passes them on: colours, a cleared screen, a title, a warning before them.
  for (const drawn of [(s: string) => s, (s: string) => `\x1b[?25l\x1b[2J\x1b[m\x1b[H\x1b]0;C:\\bin\\claude.exe\x07\x1b[31m${s}\x1b[39m\r\n`, (s: string) => `(node:1) Warning: x\r\nError: ${s}\n`, (s: string) => `Warning: x\x1b[2;1H${s.replace(' ', '\x1b[1C')}`]) {
    for (const said of background) assert.equal(resumeRefused(drawn(said)), 'background', drawn(said));
    assert.equal(resumeRefused(drawn(none)), 'none', drawn(none));
  }
  for (const other of ['', 'Error: Settings file not found', 'Invalid API key', 'Find it in claude agents', 'Your dev server is running in the background']) assert.equal(resumeRefused(other), null, other);
  // The same words in a conversation it had begun to draw, before it crashed.
  for (const said of [...background, none]) for (const mark of ['❯ ', '⏺ ', '  ', '  ⎿ \u00a0', '\x1b[2m❯\x1b[22m ', '⏺ It says:\r\n\x1b[2C', '⏺ It says:\r\n\x1b[6;3H']) assert.equal(resumeRefused(`${mark}${said}\r\nError: out of memory`), null, mark + said);
});
