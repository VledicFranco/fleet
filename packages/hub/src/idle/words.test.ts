// What Lysica's note says of the account a worker stopped on, case by case (PLAN-ENDED, ADR-058): by the account as it is now, for it
// may be paid for since. The note itself is read in ../api/idle-desk.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { planNow } from './words.ts';

test('PLAN-ENDED: of a worker that stopped, the note says how its account stands now, and only one that is ready can be used again', () => {
  const REFUSED = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due", LIMIT = 'You\'ve hit your weekly limit';
  const hit = (message: string) => ({ at: 'l1', message });
  const rows: Array<[string, ReturnType<typeof planNow>, Pick<SessionInfo, 'state' | 'limitHit'>, Pick<AccountInfo, 'status' | 'depletedReason'> | undefined]> = [
    ['refused still', 'refused', { state: 'limited', limitHit: hit(REFUSED) }, { status: 'depleted', depletedReason: REFUSED }],
    ['refused since, for another session', 'refused', { state: 'limited', limitHit: hit(LIMIT) }, { status: 'depleted', depletedReason: REFUSED }],
    ['paid for', 'again', { state: 'limited', limitHit: hit(REFUSED) }, { status: 'ready', depletedReason: null }],
    ['paid for, and used up', undefined, { state: 'limited', limitHit: hit(REFUSED) }, { status: 'depleted', depletedReason: 'usage at 100%' }],
    ['nobody is logged in to it', 'refused', { state: 'limited', limitHit: hit(REFUSED) }, { status: 'needs-login', depletedReason: null }],
    ['not read yet', 'refused', { state: 'limited', limitHit: hit(REFUSED) }, { status: 'unknown', depletedReason: null }],
    ['not known to the hub', 'refused', { state: 'limited', limitHit: hit(REFUSED) }, undefined],
    ['a limit of its own', undefined, { state: 'limited', limitHit: hit(LIMIT) }, { status: 'depleted', depletedReason: LIMIT }],
    ['a limit that is over', undefined, { state: 'limited', limitHit: hit(LIMIT) }, { status: 'ready', depletedReason: null }],
    ['it works again', undefined, { state: 'idle', limitHit: hit(REFUSED) }, { status: 'depleted', depletedReason: REFUSED }],
  ];
  assert.deepEqual(rows.map(([what, , s, a]) => [what, planNow(s, a)]), rows.map(([what, want]) => [what, want]));
});
