// What Fleet tells Lysica of its releases: the words, their fixed size, and that nothing in a subject can end its line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_FROM_FLEET, NOTE_OPENING, RELEASE_SUBJECTS } from '@fleet/protocol';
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
  assert.ok(lysicaCharter().includes(`begins with ${NOTE_FROM_FLEET.trim()}, or holds "${NOTE_OPENING}" behind`), 'the charter names the same beginning, and the opening a note keeps behind typed keys');
  assert.ok(t.startsWith(NOTE_OPENING), 'every note opens with NOTE_OPENING');
});

test('O-10 AC-5: a long list is cut to a fixed size and says how many more there are, whatever a keeper sent', () => {
  const sent = { subjects: Array.from({ length: 500 }, (_, i) => `commit ${i} ${'x'.repeat(1000)}`), total: 512, dropped: 3 };
  const changes = tidyChanges(sent);
  assert.equal(changes.subjects.length, RELEASE_SUBJECTS);
  const t = releaseNews([{ kind: 'live', release: B, previous: A, changes }]);
  assert.match(t, new RegExp(`- and ${512 - RELEASE_SUBJECTS} commits more`));
  assert.match(t, /leaves out 3 commits the release before had/);
  assert.ok(t.length < 8000, `${t.length} characters`);
});

test('eight releases she has not heard of share the room of one list, the newest first', () => {
  const changes = { subjects: Array.from({ length: RELEASE_SUBJECTS - 1 }, (_, i) => `${i} ${'x'.repeat(190)}`), total: 40, dropped: 0 };
  const t = releaseNews(Array.from({ length: 8 }, (_, i) => ({ kind: 'live' as const, release: String(i).repeat(40), previous: null, changes })));
  assert.ok(t.length < 9000, `${t.length} characters`);
  assert.equal(t.match(/^- \d+ x/gm)?.length, RELEASE_SUBJECTS);
  assert.ok(t.indexOf('Release 000000000000') < t.indexOf('Release 777777777777'), 'still told oldest first');
  assert.match(t, /Release 777777777777[^]*- 0 x[^]*- and 11 commits more/);
  assert.match(t, /Release 000000000000[^\n]*\n- 40 commits\n/);
});

test('a subject stays one line: no line break, escape sequence or hidden character of it reaches her terminal', () => {
  const { subjects } = tidyChanges({ subjects: ['one\r\ntwo\u001b[201~three\u200b\u202efour', ' \u0007 '], total: 2, dropped: 0 });
  assert.deepEqual(subjects, ['one two [201~threefour']);
  assert.deepEqual(tidyChanges({ subjects: ['@docs/vision.md says so', 'Bump @types/node, mail a@b'], total: 2, dropped: 0 }).subjects, ['\\@docs/vision.md says so', 'Bump \\@types/node, mail a@b'], 'no file is attached by a subject');
});

test('a release taken back and a computer left behind say why; what is not known is said to be', () => {
  const t = releaseNews([
    { kind: 'live', release: B, previous: null, changes: null },
    { kind: 'behind', release: B, node: 'alpha', reason: 'it exited\nbefore it was up' },
    { kind: 'back', release: B, to: null, reason: 'the new hub exited (exit code 3)' },
    { kind: 'back', release: B, to: A, reason: 'npm ci\nfailed', failed: true },
  ]);
  assert.match(t, /Release bbbbbbbbbbbb of Fleet did not go live, and aaaaaaaaaaaa still runs\. Why: npm ci failed/);
  assert.match(t, /before it ran the source checkout\. What it changes is not known here\./);
  assert.match(t, /Updating the computer alpha to release bbbbbbbbbbbb failed\. Why: it exited before it was up/);
  assert.match(t, /Release bbbbbbbbbbbb of Fleet was taken back, and the source checkout runs instead\. Why: the new hub exited \(exit code 3\)/);
});
