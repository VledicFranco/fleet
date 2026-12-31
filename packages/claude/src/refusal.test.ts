// Claude Code's refusal of an account whose plan has ended or is unpaid: known by the words of the hook that ends the turn, wherever their lines are broken, and never by words somebody
// quotes; and never by the screen, where those stand in the very same place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountRefused, planRefused } from '@fleet/protocol';
import { classifyScreen, limitNotice, planRefusal } from './index.ts';
import { limited } from './screens.testkit.ts';

const ENDED = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due";
const SEAT = "Claude Code can't use your Claude subscription, usually because your organization's payment is past due, its plan has ended, or you don't have a seat that includes Claude Code";
const NOT_IN = "Claude Code isn't included in your plan";
/** Each refusal as Claude Code says it (2.1.358's strings; the first was seen live), and the part of it that Fleet keeps. */
const SAID: Array<[said: string, kept: string]> = [
  [`${ENDED} · Pay or renew at https://claude.ai/settings/billing (if you just paid, try again shortly)`, ENDED],
  [`${SEAT} · Ask an owner of your organization to check the plan at https://claude.ai/admin-settings/billing and your seat at https://claude.ai/admin-settings/members`, SEAT],
  [`${NOT_IN} · Upgrade to Pro to keep going: https://claude.ai/upgrade (if you just paid, try again shortly)`, NOT_IN],
];
/** Broken at its words into lines of so many columns, each set in under the first. */
const wrapped = (text: string, cols: number) => text.split(' ').reduce((rows, word) => { if (`${rows.at(-1)} ${word}`.length > cols) rows.push(`     ${word}`); else rows.push(`${rows.pop()} ${word}`.trimStart()); return rows; }, ['']).join('\n');

test('PLAN-ENDED: the refusal is known by its own words, whole or broken at 30 and 60 columns, without what it offers behind them, and is no limit', () => {
  for (const [said, kept] of SAID) {
    for (const text of [said, wrapped(said, 60), wrapped(said, 30), `\n${said}\n`, kept]) assert.equal(planRefusal(text), kept, text);
    assert.equal(limitNotice(said), null);
    assert.deepEqual([planRefused(kept), accountRefused({ status: 'depleted', depletedReason: kept }), accountRefused({ status: 'ready', depletedReason: kept })], [true, true, false], 'the node, the hub and the page know it again');
  }
  for (const words of ["You've hit your weekly limit", 'usage at 100%', 'Usage limit reached', '', null, undefined]) assert.equal(planRefused(words), false, String(words));
});

test('PLAN-ENDED: the same words inside a sentence are no refusal', () => {
  for (const [said, kept] of SAID) for (const text of [`The log says: ${said}`, `«${kept}»`, `> ${said}`, `It failed.\n${said}`]) assert.equal(planRefusal(text), null, text);
  for (const text of ['', "Claude Code can't use your Claude subscription", "Claude Code can't use your Claude subscription, they wrote", "Claude Code isn't included in your plan, says the page", 'API Error: 529 overloaded', "You've hit your weekly limit · resets 3am (UTC)"]) assert.equal(planRefusal(text), null, text);
});

test('PLAN-ENDED: no screen tells it: Claude Code draws it where a tool\'s output and a pasted text stand too', () => {
  const box = `\n\n${'─'.repeat(60)}\n❯ \n${'─'.repeat(60)}\n  ? for shortcuts`;
  for (const [said] of SAID) for (const cols of [120, 60, 30]) {
    for (const screen of [limited(said, cols, ''), `⏺ Bash(tail app.log)\n${limited(said, cols, '').split('\n').slice(1).join('\n')}`, `⏺ ${said}`, `❯ ${said}`]) assert.equal(classifyScreen(screen + box).limit, null, screen);
  }
});
