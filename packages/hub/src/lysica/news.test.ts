// What Fleet tells Lysica of its releases: the words, their fixed size, and that nothing in a subject can end its line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_FROM_FLEET, RELEASE_SUBJECTS } from '@fleet/protocol';
import { lysicaCharter } from './persona.ts';
import { releaseNews, tidyChanges } from './news.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

test('a release that went live: its version, the one before, each subject on a line; Fleet\'s own words, as her charter says', () => {
  const t = releaseNews([{ kind: 'live', release: B, previous: A, changes: { subjects: ['Cards answer in one tap', 'A session shows its memory'], total: 2, dropped: 0 } }]);
  assert.ok(t.startsWith(NOTE_FROM_FLEET));
  assert.match(t, /not the owner/);
  assert.match(t, /Release bbbbbbbbbbbb of Fleet is live; before it ran aaaaaaaaaaaa\. What changed, newest first:\n- Cards answer in one tap\n- A session shows its memory\n/);
  assert.doesNotMatch(t, /more|leaves out/);
  assert.ok(lysicaCharter().includes(`begins with ${NOTE_FROM_FLEET.trim()} is Fleet itself`), 'the charter names the same beginning');
});

test('a long list is cut to a fixed size and says how many more there are, whatever a keeper sent', () => {
  const sent = { subjects: Array.from({ length: 500 }, (_, i) => `commit ${i} ${'x'.repeat(1000)}`), total: 512, dropped: 3 };
  const changes = tidyChanges(sent);
  assert.equal(changes.subjects.length, RELEASE_SUBJECTS);
  const t = releaseNews([{ kind: 'live', release: B, previous: A, changes }]);
  assert.match(t, new RegExp(`- and ${512 - RELEASE_SUBJECTS} commits more`));
  assert.match(t, /leaves out 3 commits the release before had/);
  assert.ok(t.length < 8000, `${t.length} characters`);
});

test('a subject stays one line: no line break, escape sequence or hidden character of it reaches her terminal', () => {
  const { subjects } = tidyChanges({ subjects: ['one\r\ntwo\u001b[201~three\u200b\u202efour', ' \u0007 '], total: 2, dropped: 0 });
  assert.deepEqual(subjects, ['one two [201~threefour']);
});

test('a release taken back and a computer left behind say why; what is not known is said to be', () => {
  const t = releaseNews([
    { kind: 'live', release: B, previous: null, changes: null },
    { kind: 'behind', release: B, node: 'alpha', reason: 'it exited\nbefore it was up' },
    { kind: 'back', release: B, to: null, reason: 'the new hub exited (exit code 3)' },
  ]);
  assert.match(t, /before it ran the source checkout\. What it changes is not known here\./);
  assert.match(t, /The computer alpha could not take release bbbbbbbbbbbb and runs the one before\. Why: it exited before it was up/);
  assert.match(t, /Release bbbbbbbbbbbb of Fleet was taken back, and the source checkout runs instead\. Why: the new hub exited \(exit code 3\)/);
});
