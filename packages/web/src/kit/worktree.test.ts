// A session's own git worktree in the page (N-7, ADR-025): New session never falls back to the shared folder, Remove
// always says what became of the copy, a kept one with why and where, and the timeline says it again in plain words, a
// copy that stays or a removal that failed in a warning's tone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent, WorktreeFate } from '@fleet/protocol';
import { removeByHand, unconfirmedReason } from '@fleet/protocol/browser';
import { ui } from '../data/index.ts';
import { createElement } from 'react';
import { calls, draw, hub, newPage, put, wait } from '../page.testkit.ts';
import { eventDetail, eventText, eventTone } from './events.ts';
import { EventList } from './widgets.tsx';
import { copyLine, forgetSession, removeTitle, worktreeProblem, worktreeToast } from './worktree.ts';

const at = { path: '/w/repo/.claude/worktrees/fix-1a2b3c4d', branch: 'fleet/fix-1a2b3c4d' };
const fate = (over: Partial<WorktreeFate>): WorktreeFate => ({ ...at, fate: 'kept', ...over });

test('N-7 AC-3: Remove says when its copy stays, and why', () => {
  assert.deepEqual(worktreeToast(fate({ reason: 'it has 1 change not committed and 2 new files' })), {
    tone: 'warn', title: 'Its separate copy stays', body: `It is in ${at.path}, on ${at.branch}. It has 1 change not committed and 2 new files.`,
  });
  const byHand = `git worktree remove ${at.path}`;
  assert.deepEqual(worktreeToast(fate({ reason: `Fleet could not confirm that the work on ${at.branch} reached main; once it has, remove it by hand: ${byHand}` })), {
    tone: 'warn', title: 'Its separate copy stays', body: `It is in ${at.path}, on ${at.branch}. Fleet could not confirm that the work on ${at.branch} reached main; once it has, remove it by hand: ${byHand}`,
  }, 'a branch keeps its spelling, and a command to copy gets no full stop');
  const rebuilt = 'Folders that git ignores and one command rebuilds (node_modules, dist and the like) go too, with anything put in them by hand.';
  // Where that line is: the session's own page is closed by then.
  const later = 'The list («Everything») says once it is gone, or why it stays, under Activity.';
  // Decided, not done: git may still keep it, or its branch, so the toast promises neither and says where that will stand.
  assert.deepEqual(worktreeToast(fate({ fate: 'removing' })), { tone: 'ok', title: 'Removing its separate copy too', body: `Git shows nothing uncommitted in it, and its commits are in the main checkout's history. ${rebuilt} ${later}` });
  assert.equal(worktreeToast(fate({ fate: 'removing', reason: `its branch ${at.branch} stays: its changes reached main by a squash or a rebase` }))?.body,
    `Git shows nothing uncommitted in it. Its branch ${at.branch} stays: its changes reached main by a squash or a rebase. ${rebuilt} ${later}`, 'a squash: its commits are in no history, and what stays is said');
  assert.doesNotMatch(worktreeToast(fate({ fate: 'removing', reason: `its branch ${at.branch} stays: the main checkout is on a detached HEAD, so no other branch is known to hold its commits` }))?.body ?? '', /would be lost|history/, 'nor is a branch claimed to hold them');
  assert.deepEqual(worktreeToast(fate({ fate: 'removed', reason: `its folder was already gone; its branch ${at.branch} stays` })), { tone: 'info', title: 'Its separate copy is gone', body: `It was in ${at.path}, on ${at.branch}. Its folder was already gone; its branch ${at.branch} stays.` });
  assert.deepEqual(worktreeToast(fate({ fate: 'partly', reason: 'git removed part of it and gave up' })), { tone: 'warn', title: 'Part of its separate copy stays', body: `What is left is in ${at.path}. Git removed part of it and gave up.` });
  assert.equal(worktreeToast(fate({ reason: undefined }))?.body, `It is in ${at.path}, on ${at.branch}.`, 'kept without a reason still says where');
  assert.equal(worktreeToast(undefined), null, 'a session without one, or an older node: nothing to say');
  assert.match(removeTitle({ worktree: { ...at, base: 'a'.repeat(40), repo: '/w/repo' } }) ?? '', /^Its separate copy \(fleet\/fix-1a2b3c4d\) goes with it only when git shows nothing uncommitted in it and its work is in the main checkout's branch\. Folders that git ignores .* go too, .*by hand\. Otherwise it stays, as it does while it holds any other file git ignores, such as the pages its browser opened, and Fleet says where and why\.$/);
  assert.equal(removeTitle({}), undefined);
});

test('N-7 AC-3: Remove posts once, then toasts what became of its copy; a refusal is thrown for its button to show', async () => {
  newPage();
  const toasts = () => ui.get().toasts.map((t) => [t.tone, t.title]);
  const before = toasts().length;
  hub.set('/api/sessions/s%201/forget', () => ({ ok: true, worktree: fate({ reason: 'it has 3 new files' }) }));
  await forgetSession('s 1');
  assert.deepEqual(calls.map((c) => c.path), ['/api/sessions/s%201/forget']);
  assert.deepEqual(toasts().slice(before), [['warn', 'Its separate copy stays']]);
  hub.set('/api/sessions/s2/forget', () => ({ ok: true }));
  await forgetSession('s2');
  assert.equal(toasts().length, before + 1, 'no worktree: nothing more to say');
  hub.set('/api/sessions/s3/forget', () => { throw new Error('session is still running; kill it first'); });
  await assert.rejects(forgetSession('s3'), /still running/);
  assert.equal(toasts().length, before + 1, 'the refusal is the caller\'s to show, once');
});

test('N-7 AC-1: New session: a worktree asked for on a computer that cannot make one stops the start; it never means the shared folder', () => {
  assert.match(worktreeProblem(true, { name: 'mini' }) ?? '', /^The Fleet on mini is too old/);
  // A node that understands worktrees but whose git cannot make one says why, before the start: never after it.
  assert.equal(worktreeProblem(true, { name: 'mini', worktrees: false, worktreesRefusal: 'git is not installed on this computer' }),
    'mini cannot make a separate copy of the repository: git is not installed on this computer. Switch that off, or fix git there.');
  assert.equal(worktreeProblem(true, { name: 'mini', worktrees: true }), null);
  assert.equal(worktreeProblem(false, { name: 'mini' }), null);
  assert.equal(worktreeProblem(true, undefined), null, 'no computer: the dialog says that first');
});

const event = (kind: string, data: Record<string, unknown>) => ({ id: 1, at: '2026-01-01T00:00:00.000Z', kind, data, nodeId: 'n1', sessionId: 's1', accountId: null, actor: 'system' }) as FleetEvent;
const said = (e: FleetEvent) => [eventText(e), eventTone(e), eventDetail(e)];

test('N-7 AC-3: the timeline says what became of a copy in plain words, a copy that stays as a warning; a removal that failed is never read as done', () => {
  const kept = 'it has 1 change not committed';
  assert.deepEqual(said(event('session.worktree', fate({ fate: 'removed', tip: 'c'.repeat(40) }))), ['A session\'s separate copy went with it', 'ok', '']);
  assert.deepEqual(said(event('session.worktree', fate({ reason: kept }))), ['A session\'s separate copy stays', 'warn', `It is in ${at.path}, on ${at.branch}. It has 1 change not committed.`]);
  assert.deepEqual(said(event('session.worktree', fate({ fate: 'partly', reason: 'git removed part of it and gave up' }))), ['Part of a session\'s separate copy stays', 'warn', `What is left is in ${at.path}. Git removed part of it and gave up.`]);
  assert.deepEqual(said(event('session.worktree', { path: at.path })), ['A session\'s separate copy stays', 'warn', `It is in ${at.path}.`], 'a fate it does not know is never read as gone');
  assert.deepEqual(said(event('audit.forget', { failed: 'node unreachable', worktree: at.path, branch: at.branch })), ['A removal did not go through', 'warn', 'node unreachable']);
  assert.deepEqual(said(event('audit.forget', { worktree: at.path, branch: at.branch })), ['Removed a session', 'plain', '']);
  assert.deepEqual(said(event('audit.kill', { failed: 'node unreachable' })), ['A stop did not go through', 'warn', 'node unreachable'], 'a failed stop now says why too');
});

test('N-7: a start in its own worktree that git refused for Lysica is on the owner\'s timeline with git\'s own line; a start that went through, as before', () => {
  const git = 'could not make a worktree in /w: fatal: a.bin: smudge filter lfs failed';
  assert.deepEqual(said(event('audit.spawn', { failed: git, worktree: true })), ['A start did not go through', 'warn', git]);
  assert.deepEqual(said(event('audit.spawn', { cwd: '/srv/shop', branch: at.branch })), ['Started a session', 'plain', '/srv/shop']);
});

const long = `Fleet could not confirm that the work on ${at.branch} reached main; once it has, remove it by hand: delete what git ignores in it (node_modules/, packages/web/node_modules/, packages/hub/dist/), then `;

test('N-7 AC-3: the line that stays names the session, says the folder and the whole reason, and gives the command apart, to copy', async () => {
  newPage();
  const e = event('session.worktree', fate({ reason: `${long}git worktree remove ${at.path}` }));
  const command = `git -C /w/repo worktree remove ${at.path}`;
  const says = `It is in ${at.path}, on ${at.branch}. ${long.trim()}`;
  assert.deepEqual(copyLine(e), { session: 'fix', says, command });
  assert.equal(eventDetail(e), `${says} ${command}`, 'whole, not cut at 90');
  const copied: string[] = [];
  put('navigator', { clipboard: { writeText: async (v: string) => { copied.push(v); } } });
  const p = await draw(createElement(EventList, { events: [e], sessionName: () => undefined, testId: 'events' }));
  const line = p.text('events') ?? '';
  for (const words of ['separate copy staysfix', says, command]) assert.ok(line.includes(words), `${words}: ${line}`);
  assert.equal(p.text('copy-command'), command);
  await p.tap('copy-command-button');
  assert.deepEqual(copied, [command]);
  // A page on plain http has no clipboard: the command is selected instead, and it says so.
  const selected: unknown[] = [];
  put('navigator', {});
  put('getSelection', () => ({ selectAllChildren: (n: { textContent: string }) => { selected.push(n.textContent); } }));
  await p.tap('copy-command-button');
  assert.deepEqual([copied.length, selected, ui.get().toasts.at(-1)?.title], [1, [command], 'Selected: copy it from there']);
  await p.close();
});

test('N-7 AC-3: a command to copy is only ever Fleet\'s own, on a folder a shell reads as one word; every other word stays plain text', () => {
  // The node's own sentence, by the function that writes it there (workdirs/worktree-rules.ts).
  const line = (path: string, reason = unconfirmedReason(at.branch, 'main', path)) => copyLine(event('session.worktree', { ...at, path, fate: 'kept', reason }))!;
  assert.equal(line('/w/my repo/.claude/worktrees/x-1a2b3c4d').command, 'git -C "/w/my repo" worktree remove "/w/my repo/.claude/worktrees/x-1a2b3c4d"');
  assert.equal(line('C:\\w\\r\\.claude\\worktrees\\x').command, 'git -C "C:\\w\\r" worktree remove "C:\\w\\r\\.claude\\worktrees\\x"');
  for (const path of ['\\\\srv\\share\\.claude\\worktrees\\x', '/w/$(x)/.claude/worktrees/x', '/w/`x`/.claude/worktrees/x', '/w/a";x;"/.claude/worktrees/x', '/w/%x%/.claude/worktrees/x', '/w/elsewhere']) {
    const l = line(path);
    assert.equal(l.command, undefined, path);
    assert.ok(l.says.endsWith(`git worktree remove ${path}`), 'said as it came, with nothing to copy');
  }
  assert.equal(line(at.path, 'git did not remove it: git worktree remove /other').command, undefined, 'git\'s own line, about another folder');
  // Pasted, the command would delete what these say nobody looked at or holds elsewhere: the words stay, with no button.
  for (const why of ['it has files that git ignores and no commit holds: .env; once none of those files is needed, delete them, then remove it by hand: ', 'the repository\'s own git settings (.git/config) hold one that is not on Fleet\'s short list of settings that run no command; once they hold only those and nothing in it is needed, remove it by hand: ']) {
    const l = line(at.path, `${why}${removeByHand(at.path)}`);
    assert.equal(l.command, undefined, why);
    assert.ok(l.says.endsWith(removeByHand(at.path)), l.says);
  }
  assert.equal(copyLine(event('audit.forget', { worktree: at.path })), null);
  // Its session is gone from the list by then: its name is the one Fleet gave the folder and the branch.
  assert.deepEqual(['fleet/1a2b3c4d', 'fleet/fix-the-login-1a2b3c4d', 'main', undefined].map((branch) => copyLine(event('session.worktree', { path: at.path, branch, fate: 'kept' }))!.session), ['1a2b3c4d', 'fix-the-login', '', '']);
});

test('N-7 AC-3: a toast stays as long as it takes to read: one that says where a copy stays, and why, is not gone after five seconds', async () => {
  newPage();
  const there = (title: string) => ui.get().toasts.some((t) => t.title === title);
  ui.toast('ok', 'Address copied');
  ui.toast('warn', 'Its separate copy stays', `It is in ${at.path}, on ${at.branch}. ${long}git worktree remove ${at.path}`);
  ui.toast('info', 'No end', 'x'.repeat(5000));
  await wait(6000);
  assert.deepEqual([there('Address copied'), there('Its separate copy stays')], [false, true]);
  await wait(10_000);
  assert.equal(there('Its separate copy stays'), true);
  await wait(15_000);
  assert.deepEqual([there('Its separate copy stays'), there('No end')], [false, false]);
});
