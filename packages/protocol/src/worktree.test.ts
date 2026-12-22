// N-7's contract (ADR-025): a session's own git worktree, as the node, the hub and the page read it. Every field is
// optional, so a node, a hub and a page of different releases keep talking (PROTOCOL_VERSION stays 1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NodeHello, NodeToHub, PROTOCOL_VERSION, SessionInfo, SpawnParams, WORKTREE_FATES, WORKTREE_FORGET_MS, WORKTREE_SPAWN_MS, WorktreeFate } from './index.ts';

const hello = { t: 'hello', protocol: PROTOCOL_VERSION, nodeId: 'n1', name: 'laptop', hostname: 'h', os: 'linux', version: '0.1.0', claudeVersion: null, roots: ['/work'] };
const session = {
  id: 's1', nodeId: 'n1', accountId: 'a1', name: 'wt1', cwd: '/work/repo/.claude/worktrees/wt1-0123abcd', role: 'worker', state: 'idle',
  createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z', cols: 120, rows: 40, autoRotate: false, grant: 'observe',
};
const worktree = { path: '/work/repo/.claude/worktrees/wt1-0123abcd', branch: 'fleet/wt1-0123abcd', base: 'a'.repeat(40), repo: '/work/repo' };

test('N-7: a node says it makes worktrees in its hello; an older one says nothing, and a reader drops what it does not know', () => {
  assert.equal(NodeHello.parse(hello).worktrees, undefined);
  assert.equal(NodeHello.parse({ ...hello, worktrees: true }).worktrees, true);
  // One whose git cannot says why, so the hub and New session say it before anyone asks for one.
  const cannot = { ...hello, worktrees: false, worktreesRefusal: 'git is not installed on this computer' };
  assert.deepEqual(NodeHello.parse(cannot), cannot);
  assert.equal(NodeHello.safeParse({ ...cannot, worktreesRefusal: 1 }).success, false);
  // What an older hub does with the new field, and this one with a field of a later node: zod strips unknown keys.
  assert.equal('later' in NodeHello.parse({ ...hello, later: true }), false);
  assert.equal(PROTOCOL_VERSION, 1);
});

test('N-7: an inventory lists the spawns whose worktree git is still making; an older node sends none', () => {
  const inventory = { t: 'inventory', accounts: [], sessions: [] };
  assert.deepEqual(NodeToHub.parse(inventory), inventory);
  assert.deepEqual(NodeToHub.parse({ ...inventory, starting: ['spawn-1'] }), { ...inventory, starting: ['spawn-1'] });
  assert.equal(NodeToHub.safeParse({ ...inventory, starting: [''] }).success, false, 'a spawn id is never empty');
});

test('N-7: a spawn asks for a worktree only with worktree: true, and a session made in one names it', () => {
  const spawn = { accountId: 'a1', cwd: '/work/repo' };
  assert.equal(SpawnParams.parse(spawn).worktree, undefined);
  assert.equal(SpawnParams.parse({ ...spawn, worktree: true }).worktree, true);
  assert.equal(SpawnParams.safeParse({ ...spawn, worktree: 'yes' }).success, false);
  assert.deepEqual(SessionInfo.parse({ ...session, worktree }).worktree, worktree);
  assert.equal(SessionInfo.parse({ ...session, cwd: '/work/repo' }).worktree, undefined);
  assert.equal(SessionInfo.safeParse({ ...session, worktree: { path: worktree.path } }).success, false, 'its branch, base and repository are always there');
});

test('N-7: what became of a worktree is one shape, in the forget\'s answer and in the event session.worktree', () => {
  assert.deepEqual([...WORKTREE_FATES], ['removing', 'removed', 'partly', 'kept']);
  const kept = { path: worktree.path, branch: worktree.branch, fate: 'kept', reason: '2 changes not committed, 1 new file' };
  assert.deepEqual(WorktreeFate.parse(kept), kept);
  const removed = { path: worktree.path, branch: worktree.branch, fate: 'removed', tip: 'b'.repeat(40) };
  assert.deepEqual(WorktreeFate.parse(removed), removed);
  for (const fate of ['deleted', 'gone', '']) assert.equal(WorktreeFate.safeParse({ ...kept, fate }).success, false, fate);
  assert.equal(WorktreeFate.safeParse({ fate: 'kept', reason: 'x' }).success, false, 'it always says where, and which branch');
  // The event travels as any node event: the hub stores its data as it came.
  const event = { t: 'event', event: { at: '2027-01-01T00:00:00.000Z', nodeId: 'n1', sessionId: 's1', kind: 'session.worktree', data: removed } };
  assert.deepEqual(NodeToHub.parse(event), event);
});

test('N-7: a refusal can carry the owner\'s telling beside Fleet\'s words; an older node sends only `error`, an older hub drops it', () => {
  const said = { t: 'rpc.result', id: 3, ok: false, error: 'could not make a worktree in /work/repo: git refused (git\'s own words are on the owner\'s page)' };
  assert.deepEqual(NodeToHub.parse(said), said);
  const both = { ...said, ownerError: 'could not make a worktree in /work/repo: fatal: a.bin: smudge filter lfs failed' };
  assert.deepEqual(NodeToHub.parse(both), both);
  assert.equal(NodeToHub.safeParse({ ...said, ownerError: 1 }).success, false);
});

test('N-7: the hub\'s waits for a worktree keep their values: a node of another release sets its own limits by them', () => {
  // A node decides a removal under a limit shorter than WORKTREE_FORGET_MS of its own build; a later hub that waited less
  // would cut its answer short, so neither wait may shrink. The spec states both (4 minutes, 60 s).
  assert.equal(WORKTREE_SPAWN_MS, 240_000);
  assert.equal(WORKTREE_FORGET_MS, 60_000);
});
