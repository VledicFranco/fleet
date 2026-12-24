// What fleet_status and fleet_release say of a computer that no release moves: words nobody takes for a fault (@fleet/protocol byHand).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetState } from '@fleet/protocol';
import { registerFleetTools } from './index.ts';
import { fakeServer, stubClient } from './stub.testkit.ts';

test('a computer that a release leaves alone reads as meant so: why, what it runs and what brings it up to date, its node stopped first; any other that was skipped, that the next release moves it, and offline only where it was', async () => {
  const { tools, server, described } = fakeServer();
  const client = stubClient([], () => ({ status: 200, data: {} })), st = await client.fleet(), sha = 'b'.repeat(40);
  const node = (id: string, more: object) => ({ ...st.nodes[0], id, name: id, online: true, ...more });
  const nodes = [node('desktop', { release: null, keeper: false }), node('older', {}), node('laptop', { release: 'a'.repeat(40), keeper: true }), node('fresh', { release: null, keeper: true }), node('server', { release: sha, keeper: true })];
  const part = (nodeId: string, state: string, detail?: string) => ({ nodeId, name: nodeId, state, detail });
  // `fresh` ran from a folder then, and has since been started under fleet-keeper.
  const rollout = { release: sha, state: 'done', startedAt: '2026-12-24T10:00:00.000Z', nodes: [part('server', 'done'), part('desktop', 'skipped', 'anything the hub says'), part('laptop', 'skipped', 'offline'), part('fresh', 'skipped', 'runs from a folder of its code: anything the hub says')] };
  client.fleet = async () => ({ ...st, nodes, hub: { release: sha, releasing: false, branch: 'main', rollout } }) as unknown as FleetState;
  registerFleetTools(server as never, client);
  const said = JSON.parse((await tools.get('fleet_status')!({})).content[0].text) as { nodes: Array<{ name: string; release: string | null; byHand?: string }>; release: { rollout: { nodes: Array<{ name: string; state: string; why?: string }> } } };
  assert.deepEqual(said.nodes.map((n) => [n.name, n.byHand !== undefined]), [['desktop', true], ['older', true], ['laptop', false], ['fresh', false], ['server', false]], 'one under fleet-keeper takes the next release');
  assert.match(said.nodes[0].byHand!, /from a folder of its code.*its owner.*no release.*not a fault.*which commit.*not known.*stop its node.*pull.*npm ci.*start it again/i, 'on Windows npm ci breaks the folder of a node that runs');
  const [moved, desktop, laptop, fresh] = said.release.rollout.nodes;
  assert.deepEqual([moved.state, moved.why, desktop.state], ['done', undefined, 'skipped'], 'the records keep their names');
  assert.match(desktop.why!, /on purpose.*byHand/);
  assert.match(laptop.why!, /offline then.*not a failure.*the next release moves it once it is online/i);
  assert.match(fresh.why!, /left out then.*not a failure.*the next release moves it/i);
  assert.doesNotMatch(fresh.why!, /was offline/);
  assert.doesNotMatch(laptop.why! + fresh.why!, /release again/i, 'a fact, no order: she releases only when asked');
  assert.doesNotMatch(JSON.stringify(said), /anything the hub says/);
  for (const name of ['fleet_status', 'fleet_release']) assert.match(described.get(name)!, /folder of its code[^.]*(on purpose|meant so)/, name);
});
