// The arrow of a card in the tray (UX.md, rule 2): opening is no answer, so where a card has any of its own it is a sign without a word, and never the one button that is filled.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { PluginState } from '@fleet/protocol';
import { draw, newPage } from '../page.testkit.ts';
import { Decisions, type PluginActs } from './index.ts';
import { decide } from './decide.testkit.ts';

const acts: PluginActs = { press: async () => undefined, mend: async () => undefined, openLink: () => undefined };
beforeEach(newPage);

/** A calendar's card with one thing that waits, whose answers are these: none is said to be the first. */
const calendar = (actions: Array<{ id: string; label: string }>) => ({
  id: 'calendar', info: { icon: 'calendar' }, instances: [{ id: 'job', title: 'Job', health: 'ok' }],
  cards: [{ id: 'day', title: 'Your day', tone: 'needs-you', at: '2026-01-01T00:00:00Z', blocks: [{ type: 'list', items: [{ id: 'clash', instance: 'job', title: 'Two things at 3 PM', tone: 'needs-you', at: '2026-01-02T00:00:00Z', actions }] }] }],
}) as unknown as PluginState;

for (const sheet of [true, false]) {
  const shown = async (actions: Array<{ id: string; label: string }>) => {
    const items = decide({ online: new Set(['n']), sessions: [], suggestions: new Map(), tasks: [], plugins: [calendar(actions)] });
    return draw(createElement(Decisions, { items, count: 1, lost: false, greeted: true, returns: 0, sheet, open: !sheet, onOpen: () => undefined, plugins: acts }));
  };
  test(`a plugin's card opens by its arrow, ${sheet ? 'on the sheet' : 'beside the canvas'}: its page is no word among its answers; with no answer of its own it is the one button`, async () => {
    for (const actions of [[{ id: 'fine', label: 'It is fine' }], [{ id: 'yes', label: 'Allow' }, { id: 'no', label: 'Do not allow' }]]) {
      const p = await shown(actions);
      assert.deepEqual([p.text('need-open'), /\bdecision-go\b/.test(String(p.props('need-open').className))], ['', true]);
      for (const a of actions) assert.deepEqual([p.text(`need-${a.id}`), p.props(`need-${a.id}`).className], [a.label, 'btn btn-small'], 'nothing says that one of them is recommended');
      await p.close();
    }
    const p = await shown([]);
    assert.deepEqual([p.text('need-open'), p.props('need-open').className], ['Card', 'btn btn-small btn-primary']);
    await p.close();
  });
}
