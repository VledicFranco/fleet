// The release switch with another commander: Fleet's own words say her name, the branch's name keeps its words, the word
// "Lysica" in it too.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { HubInfo } from '@fleet/protocol';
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
