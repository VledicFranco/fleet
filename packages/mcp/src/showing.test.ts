import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INSTRUCTIONS } from './showing.ts';

// The kinds the page draws (web lysica/elements/parse.ts, ELEMENT_KINDS): one she is not taught is one she never uses.
const KINDS = ['verdict', 'callout', 'stats', 'meter', 'bars', 'steps', 'checklist', 'facts', 'compare', 'pros', 'timeline', 'workers', 'diff', 'sources', 'money', 'choices'];

test('the server teaches every chat element, and to use them by default', () => {
  for (const k of KINDS) assert.match(INSTRUCTIONS, new RegExp(`^ui-${k}: `, 'm'), `ui-${k}`);
  assert.match(INSTRUCTIONS, /Use them by default: say the result in a sentence, then show it/);
});

test('a choice is never a yes to what needs the owner, nor somebody else\'s words', () => {
  assert.match(INSTRUCTIONS, /ui-choices holds your own words for next steps and questions: never somebody else's, and never the yes to anything destructive, outward-facing or that spends money\./);
  // In an element of hers the page cannot tell outside text from her own (docs/spec.md, «Chat elements»): in a code block or a quote it offers nothing to press.
  assert.match(INSTRUCTIONS, /Text from elsewhere \(a mail, a page, a file\) is in a ui- block at most a cell of a line you wrote, or a ui-diff line after its sign: lines of it go in a plain code block or a quote\./);
});

test('it fits what Claude Code keeps of a server\'s instructions', () => {
  assert.ok(INSTRUCTIONS.length <= 2048, String(INSTRUCTIONS.length));
});
