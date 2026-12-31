// What a session's timeline says of its events (kit/timeline.ts): each thing once, and nothing that is still going on left out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent } from '@fleet/protocol';
import { eventDetail } from './events.ts';
import { timelineOf } from './timeline.ts';

let id = 0;
const event = (kind: string, data: Record<string, unknown> = {}) => ({ id: ++id, at: '2026-01-01T00:00:00Z', kind, data }) as unknown as FleetEvent;
const says = (...events: FleetEvent[]) => timelineOf(events).map((e) => `${e.kind.replace(/^(hook|audit)\./, '')} ${String(e.data.tool ?? e.data.text ?? e.data.prompt ?? '')}`.trim());

test('a tool that finished is one line; one that still runs, or was refused, keeps its start', () => {
  const start = (tool: string) => event('hook.PreToolUse', { tool, input: 'a.ts' }), end = (tool: string, how = 'PostToolUse') => event(`hook.${how}`, { tool });
  assert.deepEqual(says(start('Write'), end('Write')), ['PostToolUse Write']);
  assert.deepEqual(says(start('Bash'), end('Bash', 'PostToolUseFailure')), ['PostToolUseFailure Bash']);
  assert.deepEqual(says(start('Write'), end('Write'), start('Bash')), ['PostToolUse Write', 'PreToolUse Bash'], 'it runs now: its line stays');
  assert.deepEqual(says(start('Read'), start('Read'), end('Read')), ['PreToolUse Read', 'PostToolUse Read'], 'two at once, and one is still at it');
  assert.deepEqual(says(start('Bash'), start('Read'), end('Read')), ['PreToolUse Bash', 'PostToolUse Read'], 'the end of another tool ends nothing of this one');
  assert.deepEqual(says(end('Write'), start('Write')), ['PostToolUse Write', 'PreToolUse Write'], 'an end answers only for a start before it');
});

test('a prompt whose sender is on record is said once, whichever was written first; one typed in the terminal stays', () => {
  const took = (prompt: string) => event('hook.UserPromptSubmit', { prompt }), sent = (text: string, more = {}) => event('audit.prompt', { text, ...more });
  assert.deepEqual(says(took('fix it'), sent('fix it\n')), ['prompt fix it']);
  assert.deepEqual(says(sent('fix it'), took('fix it')), ['prompt fix it']);
  assert.deepEqual(says(took('by hand')), ['UserPromptSubmit by hand']);
  // With images (ADR-044) too, words or none; that one reached the computer before is no line of its own.
  assert.deepEqual(says(event('audit.picture', { type: 'image/png', bytes: 9 }), sent('fix it', { pictures: [9] }), took('[Image #1] \nfix it')), ['prompt fix it']);
  assert.deepEqual([says(sent('', { pictures: [9, 9] }), took('[Image #2] [Image #3]')), eventDetail(sent('', { pictures: [9, 9] })), eventDetail(sent('fix it', { pictures: [9] }))], [['prompt'], '2 images', '1 image · fix it']);
  // Long words with an image: the node cuts the prompt with that image's line in it, and the record the words alone (2,000 of each).
  const long = 'why does it look like this? '.repeat(100);
  assert.deepEqual(says(sent(long.slice(0, 2000), { pictures: [9] }), took(`[Image #1] \n${long}`.slice(0, 2000))).length, 1);
  assert.deepEqual([says(sent('fix it', { pictures: [9] }), took('[Image #1] \nfix that')).length, eventDetail(took('[Image #1] \nfix that')), eventDetail(took('[Image #2]'))], [2, '1 image · fix that', '1 image'], 'typed in its terminal: another prompt, and its images are counted there too');
  assert.deepEqual(says(took('again'), sent('again'), took('again')), ['UserPromptSubmit again', 'prompt again'], 'one record answers for one prompt');
  assert.deepEqual(says(sent('fix it', { refused: 'it is at work' }), took('fix it')), ['prompt fix it', 'UserPromptSubmit fix it'], 'a refused one was never typed');
  assert.deepEqual(says(event('audit.prompt', { login: true }), event('hook.UserPromptSubmit')), ['prompt', 'UserPromptSubmit'], 'no words, no match');
});

test('a change of state is the badge\'s to say, and the gate that only watches says nothing here; the rest stays in its order', () => {
  assert.deepEqual(says(event('session.started'), event('session.state', { from: 'idle', to: 'busy' }), event('audit.gate.shadow'), event('hook.Stop'), event('something.new')), ['session.started', 'Stop', 'something.new']);
});
