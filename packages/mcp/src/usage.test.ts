// What fleet_status tells Lysica of the accounts' usage (ADR-047): figures that still hold, and when they were read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo } from '@fleet/protocol';
import { registerFleetTools } from './index.ts';
import { fakeServer, state, stubClient } from './stub.testkit.ts';

test('PLAN-ENDED: fleet_status says that an account is refused for its plan, and none of the words it was refused with; of one out of usage it says no such thing', async () => {
  const depletedReason = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due";
  const accounts = [{ id: 'a1', name: 'main', nodeId: 'n1', status: 'depleted', depletedReason, usage: null }, { id: 'a2', name: 'spare', nodeId: 'n1', status: 'depleted', depletedReason: 'usage at 100%', usage: null }] as unknown as AccountInfo[];
  const { tools, server } = fakeServer();
  registerFleetTools(server as never, stubClient([], () => ({ status: 200, data: {} }), { ...state([]), accounts }));
  const status = (await tools.get('fleet_status')!({})).content[0].text;
  assert.deepEqual((JSON.parse(status) as { accounts: Array<{ planEnded?: true }> }).accounts.map((a) => a.planEnded), [true, undefined]);
  assert.doesNotMatch(status, /subscription|past due/);
});

test('AUTO-USAGE: fleet_status gives no figure whose window is over, and says when the others were read', async () => {
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString(), readAt = ago(6);
  const st = { ...state([]), accounts: [
    { id: 'a1', name: 'main', nodeId: 'n1', status: 'ready', usage: { weekPct: 40, sessionPct: 97, observedAt: readAt, source: 'probe' } },
    { id: 'a2', name: 'spare', nodeId: 'n1', status: 'ready', usage: null },
  ] as unknown as AccountInfo[] };
  const { tools, server } = fakeServer();
  registerFleetTools(server as never, stubClient([], () => ({ status: 200, data: {} }), st));
  const { accounts } = JSON.parse((await tools.get('fleet_status')!({})).content[0].text) as { accounts: unknown[] };
  assert.deepEqual(accounts, [
    { id: 'a1', name: 'main', node: 'alpha', status: 'ready', weekPct: 40, sessionPct: null, usageReadAt: readAt, depletedUntil: null },
    { id: 'a2', name: 'spare', node: 'alpha', status: 'ready', weekPct: null, sessionPct: null, usageReadAt: null, depletedUntil: null },
  ]);
});
