// The hub's per-account cap state (H-3): held starts fill an account until released, a session's own held start does
// not fill its account for itself (Lysica's keeper), a hold released twice gives back one place, and a blocked rotation
// is handed out once and forgotten once placed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORKTREE_SPAWN_MS, type AccountInfo, type SessionInfo } from '@fleet/protocol';
import { AccountCaps, MAYBE_STARTED_MS } from './caps.ts';

const s = (id: string, accountId: string, over: Partial<SessionInfo> = {}) => ({ id, nodeId: 'n1', accountId, role: 'supervisor', state: 'exited', autoRotate: true, ...over }) as SessionInfo;

test('held starts fill an account; a session\'s own held start does not fill it for itself; releasing twice is once', () => {
  const sessions = new Map([['her', s('her', 'a1')], ['w', s('w', 'a2', { role: 'worker', state: 'idle' })]]);
  const caps = new AccountCaps(2, sessions, new Map<string, AccountInfo>());
  const revive = caps.hold('session.revive', { sessionId: 'her' })!;
  const spawn = caps.hold('session.spawn', { accountId: 'a1', role: 'worker' })!;
  assert.deepEqual([...caps.full()], ['a1']);
  assert.deepEqual([...caps.full('her')], [], 'her own revive in flight leaves her account room for her');
  caps.release(revive);
  caps.release(revive);
  assert.deepEqual([...caps.full()], [], 'one place given back, not two');
  caps.hold('session.spawn', { accountId: 'a1', role: 'worker' });
  assert.deepEqual([...caps.full()], ['a1'], 'the spawn still holds its place');
  caps.release(spawn);
  assert.equal(caps.hold('session.spawn', { accountId: 'a1', role: 'login' }), null, 'a login start holds nothing');
});

test('her revive retried after a timeout is not refused by the place her first one still holds; anyone else\'s is', () => {
  const sessions = new Map([['her', s('her', 'a1')], ['w', s('w', 'a1', { role: 'worker', state: 'idle' })]]);
  const caps = new AccountCaps(2, sessions, new Map<string, AccountInfo>());
  caps.hold('session.revive', { sessionId: 'her' }); // timed out: kept for MAYBE_STARTED_MS
  assert.doesNotThrow(() => caps.hold('session.revive', { sessionId: 'her' }), 'the keeper revives her again');
  assert.throws(() => caps.hold('session.spawn', { accountId: 'a1', role: 'worker' }), /session cap \(2\)/);
  assert.equal(caps.refusal('a1', 'her'), null);
});

test('a worktree spawn the node did not answer holds its place while git may still work, until its session turns up', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sessions = new Map<string, SessionInfo>();
  const caps = new AccountCaps(1, sessions, new Map<string, AccountInfo>());
  const lost = caps.hold('session.spawn', { accountId: 'a1', role: 'worker', worktree: true, spawnId: 'sp-1' })!;
  t.mock.timers.tick(10_000);
  caps.failed(lost, false, () => undefined);
  t.mock.timers.tick(100_000);
  assert.deepEqual([...caps.full()], ['a1'], 'a link lost at 10 s: git may work on for minutes');
  sessions.set('late', s('late', 'a2', { role: 'worker', state: 'idle', spawnId: 'sp-1' }));
  assert.deepEqual([...caps.full()], ['a2'], 'the session itself counts now, not the start too');
  sessions.clear();
  t.mock.timers.tick(WORKTREE_SPAWN_MS - 110_000);
  assert.deepEqual([...caps.full()], [], 'past the time a worktree may take, the place is free');
  const plain = caps.hold('session.spawn', { accountId: 'a1', role: 'worker' })!;
  caps.failed(plain, false, () => undefined);
  t.mock.timers.tick(MAYBE_STARTED_MS);
  assert.deepEqual([...caps.full()], [], 'any other start: as before');
});

test('a blocked rotation is announced once, handed out once, and forgotten once rotation placed it another way', () => {
  const sessions = new Map([['x', s('x', 'a1', { role: 'worker', state: 'limited' })], ['y', s('y', 'a1', { role: 'worker', state: 'limited' })]]);
  const caps = new AccountCaps(1, sessions, new Map<string, AccountInfo>());
  assert.equal(caps.block('x'), true);
  assert.equal(caps.block('x'), false, 'already waiting: not announced again');
  caps.block('y');
  caps.placed('y');
  assert.deepEqual(caps.unblock('n1', () => true), ['x'], 'y was placed another way');
  assert.deepEqual(caps.unblock('n1', () => true), [], 'handed out once');
  assert.equal(caps.block('x'), false, 'blocked again after a retry, still limited: not announced again');
  assert.equal(caps.block('y'), true, 'placed, then blocked anew: announced');
});
