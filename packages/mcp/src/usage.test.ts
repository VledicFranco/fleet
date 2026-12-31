// What fleet_status tells Lysica of the accounts' usage (ADR-047): figures that still hold, and when they were read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo } from '@fleet/protocol';
import { registerFleetTools } from './index.ts';
import { fakeServer, state, stubClient } from './stub.testkit.ts';

test('PLAN-ENDED: fleet_status and fleet_probe_usage say that an account is refused for its plan, and none of the words it was refused with; of one out of usage they say no such thing', async () => {
  const depletedReason = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due";
  const accounts = [{ id: 'a1', name: 'main', nodeId: 'n1', status: 'depleted', depletedReason, usage: null }, { id: 'a2', name: 'spare', nodeId: 'n1', status: 'depleted', depletedReason: 'usage at 100%', usage: null }] as unknown as AccountInfo[];
  const said = async (tool: string, of = accounts) => {
    const { tools, server } = fakeServer();
    registerFleetTools(server as never, stubClient([], (_, path) => ({ status: 200, data: accounts.find((a) => path.includes(a.id)) ?? {} }), { ...state([]), accounts: of }));
    return (await tools.get(tool)!({ account: of[0].name })).content[0].text;
  };
  const status = await said('fleet_status'), probed = [await said('fleet_probe_usage'), await said('fleet_probe_usage', accounts.slice(1))];
  assert.deepEqual((JSON.parse(status) as { accounts: Array<{ planEnded?: true }> }).accounts.map((a) => a.planEnded), [true, undefined]);
  assert.deepEqual(probed.map((x) => (JSON.parse(x) as { planEnded?: true }).planEnded), [true, undefined]);
  assert.doesNotMatch([status, ...probed].join(), /subscription|past due/);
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
