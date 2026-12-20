import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { allowMoreText, attention, trustAsked } from './attention.ts';
import { eventDetail, eventText, eventTone, rotationToastDetail } from './events.ts';
import { baseName, compactData, relTime, sessionFolder, shortPath, worktreeProblem } from './format.ts';

const session = (over: Partial<SessionInfo>) => ({ id: 's', nodeId: 'n', accountId: 'a', name: 'x', cwd: '/home/me/repo', role: 'worker', state: 'idle', ...over }) as SessionInfo;
const event = (kind: string, data: Record<string, unknown> = {}) => ({ id: 1, at: '2026-01-01T00:00:00.000Z', kind, data, nodeId: null, sessionId: null, accountId: null, actor: 'system' }) as FleetEvent;

test('paths and times read as the owner would say them', () => {
  assert.equal(shortPath('/home/me/Repositories/fleet'), '~/Repositories/fleet');
  assert.equal(baseName('/a/b/repo/'), 'repo');
  assert.equal(baseName('C:\\work\\repo\\'), 'repo');
  assert.equal(relTime(null), '—');
  assert.equal(relTime(new Date(Date.now() - 2 * 3600_000).toISOString()), '2h ago');
  assert.equal(compactData({ a: 1, b: '', c: null, d: 'x'.repeat(100) }), `a=1 · d=${'x'.repeat(77)}…`);
});

test('attention orders what needs the owner: permission, limit, trust, setup, suggestions', () => {
  assert.equal(attention(session({ state: 'awaiting-permission', pendingPermission: { tool: 'Write', summary: 'a.txt' } }), 0)?.kind, 'permission');
  assert.equal(attention(session({ state: 'limited' }), 3)?.kind, 'limited');
  assert.match(attention(session({ state: 'gate', gate: 'trust' }), 0)?.text ?? '', /trust ~\/repo/);
  assert.equal(attention(session({ state: 'gate', gate: 'login', role: 'login' }), 0), null, 'a login session at its login screen is doing its job');
  assert.equal(attention(session({}), 2)?.kind, 'suggestion');
  assert.equal(attention(session({}), 0), null);
});

test('the owner reads what an answer covers: the whole repository of a worktree, and edits only when it is about edits', () => {
  const worktree = { path: '/r/.claude/worktrees/x', branch: 'fleet/x', base: 'abc', repo: '/r' };
  assert.equal(trustAsked(session({ cwd: worktree.path, worktree })), '/r');
  assert.equal(trustAsked(session({})), '/home/me/repo');
  for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) assert.equal(allowMoreText(tool), 'stop asking for edits and common file commands');
  for (const tool of ['Bash', 'PowerShell', 'WebFetch', undefined]) assert.equal(allowMoreText(tool), 'stop asking for similar ones');
});

test('events are sentences with a tone and one detail', () => {
  assert.equal(eventText(event('rotation.complete')), 'Switched accounts and continued');
  assert.equal(eventText(event('session.state', { from: 'idle', to: 'busy' })), 'State: idle → busy');
  assert.equal(eventText(event('something.new')), 'something.new');
  assert.equal(eventTone(event('rotation.failed')), 'err');
  assert.equal(eventDetail(event('audit.spawn', { cwd: '/home/me/repo' })), '~/repo');
});

test('task statuses and reasons read in plain words; unknown ones pass through', async () => {
  const { taskReasonText, taskStatusText } = await import('./tasks.ts');
  assert.equal(taskStatusText('suspended'), 'waits for you');
  assert.equal(taskReasonText('folder_busy'), 'another worker is in that folder');
  assert.equal(taskReasonText('supervisor_budget'), "Lysica's budget has no worker free", 'a task of hers waiting on her budget (V-4)');
  assert.equal(taskReasonText('refused: outside_folder'), 'the file could not be checked (outside_folder)');
  assert.equal(taskReasonText('file missing'), 'file missing');
  assert.equal(taskStatusText('new_state'), 'new_state');
});

test('a delivered suggestion reads as delivered only when Claude took it', async () => {
  const { eventText, eventTone } = await import('./events.ts');
  const ev = (data: Record<string, unknown>) => ({ id: 1, at: '', kind: 'audit.suggestion.delivered', actor: 'system', data }) as unknown as FleetEvent;
  assert.deepEqual([eventText(ev({ accepted: true, withdrawn: false })), eventTone(ev({ accepted: true, withdrawn: false }))], ['A suggestion reached its session', 'ok']);
  assert.deepEqual([eventText(ev({ accepted: false, withdrawn: false })), eventTone(ev({ accepted: false, withdrawn: false }))], ['A suggestion was typed, but Claude has not confirmed it: check the session before sending it again', 'warn']);
  assert.equal(eventText(ev({ accepted: true, withdrawn: true })), 'A suggestion reached its session; its task had ended');
  assert.match(eventText({ ...ev({ withdrawn: true }), kind: 'audit.suggestion.unknown' } as FleetEvent), /; its task had ended$/);
});

test('releases read as steps: the short commit, the reason it failed, a restart for an update is no alarm', () => {
  const sha = '0123456789abcdef0123456789abcdef01234567';
  assert.equal(eventText(event('release.switched', { release: sha })), 'Switched to the new hub; watching it');
  assert.equal(eventDetail(event('release.preparing', { release: sha })), '0123456789ab');
  assert.equal(eventDetail(event('release.failed', { release: sha, stage: 'start', error: 'the hub exited (exit code 1)' })), 'the hub exited (exit code 1)');
  assert.equal(eventDetail(event('audit.release', { ref: 'origin/main', refused: 'only the owner' })), 'only the owner');
  assert.equal(eventDetail(event('audit.release', { ref: 'v2' })), 'v2');
  assert.equal(eventTone(event('node.update.failed', { release: sha })), 'err');
  assert.equal(eventTone(event('node.disconnected', { name: 'alpha' })), 'warn');
  const restart = event('node.disconnected', { name: 'alpha', update: true, reason: 'restarting into release 0123456789ab' });
  assert.deepEqual([eventText(restart), eventTone(restart), eventDetail(restart)], ['Computer is restarting', 'plain', 'restarting into release 0123456789ab']);
});

test('a rotation the session cap blocked is toasted as the cap, not as usage', () => {
  const ev = (data: Record<string, unknown>) => ({ id: 1, at: '', kind: 'rotation.unavailable', data }) as unknown as FleetEvent;
  assert.match(rotationToastDetail(ev({ reason: 'anything', cap: 2 })), /session cap/);
  assert.equal(rotationToastDetail(ev({ reason: 'every other account with headroom is at its session cap' })), 'No other account on that computer has headroom.', 'decided by data.cap, never by the wording');
  assert.equal(rotationToastDetail(ev({})), 'No other account on that computer has headroom.');
});

test('a row names the repository of a session in its own worktree, and the folder of any other', () => {
  assert.equal(sessionFolder({ cwd: '/w/repo/.claude/worktrees/fix-1a2b3c4d/sub', worktree: { path: '', branch: 'fleet/fix-1a2b3c4d', base: '', repo: '/w/repo' } }), 'repo');
  assert.equal(sessionFolder({ cwd: '/w/repo' }), 'repo');
});

test('New session: a worktree asked for on a computer that cannot make one stops the start; it never means the shared folder', () => {
  assert.match(worktreeProblem(true, { name: 'mini' }) ?? '', /^The Fleet on mini is too old/);
  assert.equal(worktreeProblem(true, { name: 'mini', worktrees: true }), null);
  assert.equal(worktreeProblem(false, { name: 'mini' }), null);
});
