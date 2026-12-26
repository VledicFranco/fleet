// A worker's conversation out of its session's events: what was said and done stands once and in its order, and what the events do not say is not made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent } from '@fleet/protocol';
import { stepText, turnsFrom, withWhole, type Turn } from './turns.ts';

let n = 0;
const ev = (kind: string, data: object = {}): FleetEvent => ({ id: ++n, at: '2026-01-01T00:00:00Z', kind, sessionId: 's', data }) as unknown as FleetEvent;
const pre = (tool: string, input = '') => ev('hook.PreToolUse', { tool, input }), post = (tool: string) => ev('hook.PostToolUse', { tool }), fail = (tool: string) => ev('hook.PostToolUseFailure', { tool });
const told = (prompt?: string) => ev('hook.UserPromptSubmit', prompt === undefined ? {} : { prompt, sentBy: null }), stop = (lastMessage?: string) => ev('hook.Stop', { lastMessage });
/** Each turn in short: its steps with what is known of each. */
const short = (turns: Turn[]) => turns.map((t) => (t.kind === 'steps' ? [...t.steps.map((s) => `${s.label} ${s.detail} ${s.state}${s.asked ? ' asked' : ''}`), ...t.failed.map((x) => `one failed: ${x}`)] : `${t.kind}: ${t.text}`));

test('a prompt, its steps in one run and the answer, in the order they happened, whatever order they come in and however often', () => {
  const all = [told('add a page'), pre('Read', '/w/app/calendar.ts'), post('Read'), pre('Bash', 'npm test'), post('Bash'), stop('Added.'), told('and a test'), pre('Edit', '/elsewhere/a.ts'), post('Edit'), stop('Done.')];
  const want = ['told: add a page', ['Read a file calendar.ts over', 'Ran a command npm test over'], 'answer: Added.', 'told: and a test', ['Edited a file /elsewhere/a.ts over'], 'answer: Done.'];
  assert.deepEqual(short(turnsFrom(all, '/w/app')), want, 'a file of its own folder is told by its place in it');
  assert.deepEqual(short(turnsFrom([...all].reverse().concat(all), '/w/app')), want);
  assert.deepEqual(turnsFrom([]), []);
  assert.deepEqual(short(turnsFrom([pre('mcp__shop__constructor'), pre('mcp__shop__add_item', '{}')])), [['constructor  open', 'add item {} open']], 'a name that a server gave its tool is only a name');
});

test('a failure is pinned on a call only where that tool had one under way; with several at once it says that one of them failed, and none of them reads as done before all ended', () => {
  const states = (...events: FleetEvent[]) => { const t = turnsFrom(events)[0] as Extract<Turn, { kind: 'steps' }>; return [t.steps.map((s) => s.state), t.failed.length]; };
  assert.deepEqual(states(pre('Bash', 'a'), fail('Bash')), [['failed'], 0]);
  assert.deepEqual(states(pre('Bash', 'a'), pre('Read', 'b'), fail('Bash'), post('Read')), [['failed', 'over'], 0], 'another tool beside it');
  assert.deepEqual(states(pre('Bash', 'a'), pre('Bash', 'b'), fail('Bash')), [['open', 'open'], 1]);
  assert.deepEqual(states(pre('Bash', 'a'), pre('Bash', 'b'), fail('Bash'), post('Bash')), [['over', 'over'], 1]);
  assert.deepEqual(states(pre('Bash', 'a'), post('Bash'), pre('Bash', 'b'), fail('Bash')), [['over', 'failed'], 0]);
  assert.deepEqual(states(fail('Bash')), [[], 1], 'its beginning is not among the events');
});

test('what was asked for and never ended does not read as done; a no given in Fleet does, until its computer refuses it; a turn that is over ends nothing by itself', () => {
  const ask = () => ev('hook.PermissionRequest', { tool: 'Bash', input: 'rm x' }), no = () => ev('audit.answer', { choice: 3, permission: { tool: 'Bash', summary: 'rm x' } });
  const step = (...then: Array<() => FleetEvent>) => short(turnsFrom([pre('Bash', 'rm x'), ...then.map((f) => f())]))[0]![0];
  assert.match(step(ask), /open asked$/);
  assert.match(step(ask, () => post('Bash')), /over asked$/);
  assert.match(step(ask, () => stop('I did not.')), /open asked$/);
  assert.match(step(ask, no), /denied asked$/);
  assert.match(step(ask, no, () => ev('audit.answer.refused', { answer: n, choice: 3 })), /open asked$/);
  assert.match(step(ask, () => ev('audit.answer', { choice: 1, permission: { tool: 'Bash' } })), /open asked$/);
  assert.deepEqual([stepText({ tool: 'Bash', label: 'Ran a command', state: 'open' }), stepText({ tool: 'Bash', label: 'Ran a command', state: 'over' })], ['Running a command', 'Ran a command']);
  // The next turn's call of the same tool is by itself: the one left open before it takes no part.
  assert.deepEqual(short(turnsFrom([pre('Bash', 'a'), told('go on'), pre('Bash', 'b'), fail('Bash')])).flat().filter((x) => / (open|failed|over)/.test(x)).map((x) => x.split(' ').at(-1)), ['open', 'failed']);
});

test('a turn that stopped with an error says so; a prompt whose words were not kept says nothing of them; an answer without words is no answer', () => {
  assert.deepEqual(short(turnsFrom([told(), stop(), ev('hook.StopFailure', { error: 'rate_limit', message: 'You have hit your limit' }), ev('hook.StopFailure', {})])), ['told: null', 'error: You have hit your limit', 'error: ']);
});

test('the newest prompt and answer are whole where the session has them whole; an older one that was cut says so, and other words are never put in its place', () => {
  const long = 'a'.repeat(5000), asked = 'b'.repeat(3000);
  const turns = turnsFrom([told(asked.slice(0, 2000)), stop(long.slice(0, 4000)), told(asked.slice(0, 2000)), stop(long.slice(0, 4000))]);
  const seen = (all: Turn[]) => all.map((t) => (t.kind === 'told' || t.kind === 'answer' ? [t.text!.length, t.cut] : null));
  assert.deepEqual(seen(withWhole(turns, { lastPrompt: asked, lastMessage: long })), [[2000, true], [4000, true], [3000, false], [5000, false]]);
  assert.deepEqual(seen(withWhole(turns, { lastPrompt: 'something else', lastMessage: null })), [[2000, true], [4000, true], [2000, true], [4000, true]]);
});
