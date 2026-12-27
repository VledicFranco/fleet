// A question of Claude's own in the tray (UX.md, «A question of Claude's own is never answered with a yes or a no»): its terminal answers it, and one tap dismisses it.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { calls, draw, newPage, wait } from '../page.testkit.ts';
import { Decisions, type PluginActs } from './index.ts';
import { decide } from './decide.testkit.ts';

const at = '2026-01-01T00:00:01Z', summary = 'Drop the old table?\n1. Yes\n2. No';
const asks = { id: 'api', name: 'api', nodeId: 'n', role: 'worker', cwd: '/w', createdAt: at, stateAt: at, state: 'awaiting-permission', pendingPermission: { tool: 'AskUserQuestion', summary, at } } as unknown as SessionInfo;
const acts: PluginActs = { press: async () => undefined, mend: async () => undefined, openLink: () => undefined };
beforeEach(newPage);

for (const sheet of [true, false]) {
  test(`a question of Claude's own is no permission, ${sheet ? 'on the sheet' : 'beside the canvas'}: its card has its answers to read, opens its terminal, and only dismisses it`, async () => {
    const items = decide({ online: new Set(['n']), sessions: [asks], suggestions: new Map(), tasks: [], plugins: [] });
    const p = await draw(createElement(Decisions, { items, count: 1, lost: false, greeted: true, returns: 0, sheet, open: !sheet, onOpen: () => undefined, plugins: acts }));
    assert.deepEqual([p.text('quick-approve'), p.text('quick-deny'), p.text('need-open'), p.text('quick-dismiss')], [null, null, 'Open the terminal', 'Dismiss the question']);
    assert.deepEqual([p.text('decision-exact'), p.props('decision-exact').className], [summary, 'asked-for asked-words']);
    assert.match(p.text('needs-you')!, /api Asks you to choose:/);
    await p.tap('quick-dismiss');
    assert.equal(calls.length, 0, 'it has just come');
    await wait(500);
    for (let i = 0; i < 2; i++) await p.tap('quick-dismiss');
    assert.deepEqual(calls.map((c) => [c.path, c.body.choice, (c.body.asked as { tool: string }).tool]), [['/api/sessions/api/answer', 3, 'AskUserQuestion']]);
    await p.close();
  });
}
