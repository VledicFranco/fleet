// The release switch with another commander: Fleet's own words say her name, the branch's name keeps its words, the word
// "Lysica" in it too. And a computer that its owner updates by hand: no release moves it, and that is no fault.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { HubInfo, NodeInfo } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { draw, newPage } from '../page.testkit.ts';
import { commands } from '../commander.testkit.ts';
import { ComputersPanel } from './index.ts';

beforeEach(async () => { newPage(); await commands('aurora'); });
afterEach(() => commands('lysica'));

test('the release switch says her name and the branch as it is', async () => {
  const hub: HubInfo = { release: 'abc1234', keeper: true, releasing: false, branch: 'Lysica-v2', supervisor: false, rollout: null };
  const p = await draw(createElement(ComputersPanel, { nodes: [], hub }));
  assert.notEqual(p.text('Lets Aurora put commits that are already on Lysica-v2 on every computer, with the same canary'), null, 'the switch\'s title');
  await p.close();
});

test('a computer that runs from a folder of Fleet\'s code is not «behind»: its row says so, what brings it up to date, and the question before a release that it stays as it is', async () => {
  const hub: HubInfo = { release: 'b'.repeat(40), keeper: true, releasing: false, branch: 'origin/main', supervisor: false, rollout: null };
  const node = (name: string, more: Partial<NodeInfo>) => ({ id: name, name, hostname: name, os: 'linux', version: '1', roots: ['/w'], online: true, lastSeen: '', claudeVersion: '2.1.0', ...more }) as NodeInfo;
  const nodes = [node('desk', { release: null, keeper: false }), node('laptop', { release: 'a'.repeat(40), keeper: true })];
  const p = await draw(createElement(ComputersPanel, { nodes, hub }));
  const [desk, laptop] = ['desk', 'laptop'].map((n) => p.text(`node-card-${n}`) ?? '');
  assert.match(desk, /runs from a folder of Fleet's code/);
  assert.match(desk, /releases leave it as it is.*stop its node.*pull.*npm ci.*start it again/i, 'on Windows npm ci breaks the folder of a node that runs');
  assert.doesNotMatch(desk, /behind|source|null|skipped/);
  assert.match(laptop, /release aaaaaaaa.*behind/);
  assert.doesNotMatch(laptop, /folder/);
  await p.tap('release-go');
  const asks = ui.get().dialog;
  assert.match(asks?.kind === 'confirm' ? String(asks.body) : '', /desk stays as it is: it runs from a folder of Fleet's code\.$/);
  ui.close();
  // Where the hub itself runs from a folder there is no release to be left out of.
  await p.show(createElement(ComputersPanel, { nodes, hub: { ...hub, release: null } }));
  assert.doesNotMatch(p.text('node-card-desk') ?? '', /releases/i);
  await p.close();
});
