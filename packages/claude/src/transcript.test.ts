// What Fleet reads off a transcript's name, and off what a resume printed as it ended: both decide which conversation a session goes on in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { resumeRefused } from './launch.ts';
import { conversationId, transcriptPath } from './transcript.ts';

const ID = '3f2b8c1e-0a4d-4e6f-9b7a-5c1d2e3f4a5b';

test('a transcript names its conversation by a plain session id; no flag, path, other form or value is one', () => {
  assert.equal(conversationId(transcriptPath(path.join('home', 'acc'), '/w', ID)), ID);
  for (const not of [ID, `/p/${ID}`, `/p/${ID.toUpperCase()}.jsonl`, `/p/--resume.jsonl`, `/p/${ID} -p.jsonl`, `/p/${ID}.jsonl.jsonl`, `/p/${ID}\n.jsonl`, `/p/${ID}.jsonl/`, '', '.jsonl', null, undefined, 7, [ID]]) assert.equal(conversationId(not), null, JSON.stringify(not));
});

test('why a resume ended: the conversation runs in the background, or there is none; any other words say neither', () => {
  assert.equal(resumeRefused(`Session ${ID} is running in the background. Open it with: claude attach 3f2b8c1e`), 'background');
  assert.equal(resumeRefused('Find it in claude agents'), 'background');
  assert.equal(resumeRefused(`No conversation found with session ID: ${ID}`), 'none');
  for (const other of ['', 'Error: Settings file not found', 'Invalid API key']) assert.equal(resumeRefused(other), null, other);
});
