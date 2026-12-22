// One word of a command the owner pastes: what a shell could read more into than that is given in no command at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removeByHand, shellWord, UNCONFIRMED, unconfirmedReason } from './browser.ts';

test('N-7: a folder is one word of a pasted command in sh, PowerShell and cmd, in quotes where it needs them, or none', () => {
  for (const s of ['/w/repo', 'C:/w/a', '/w/a@b+c=d']) assert.equal(shellWord(s), s);
  for (const s of ['/w/my repo', 'C:\\w\\a', '/w/año', '/w/**/x', '/w/a (1)', '/w/a,b', '/w/a#b', '/w/a~b']) assert.equal(shellWord(s), `"${s}"`);
  for (const s of ['', '/w/$(x)', '/w/$x', '/w/`x`', '/w/a"b', "/w/a'b", '/w/a;b', '/w/a|b', '/w/a&b', '/w/a<b', '/w/a>b', '/w/%x%', '/w/a!b', '/w/a^b', '/w/a\nb', '/w/a\u202eb', '--edit.x', '-x', '~/x', '@x', '#x', ' x', '/w/a b\\', 'C:\\',
    // Two backslashes in double quotes are one in sh: a share would be another folder.
    '\\\\srv\\share', 'C:\\w\\\\a']) assert.equal(shellWord(s), null, JSON.stringify(s));
});

test('N-7: a copy whose work may not be in the main branch: one sentence for the node that writes it and the page that reads it, and one spelling of the command it ends in', () => {
  assert.equal(removeByHand('/w/x'), 'git worktree remove /w/x');
  assert.equal(removeByHand('/w/x', '/w'), 'git -C /w worktree remove /w/x', 'from any folder');
  const reason = unconfirmedReason('fleet/a', 'main', '/w/x', 'delete what git ignores in it (dist/), then ');
  assert.equal(reason, 'Fleet could not confirm that the work on fleet/a reached main; once it has, remove it by hand: delete what git ignores in it (dist/), then git worktree remove /w/x');
  assert.ok(reason.startsWith(UNCONFIRMED) && reason.endsWith(` ${removeByHand('/w/x')}`));
});
