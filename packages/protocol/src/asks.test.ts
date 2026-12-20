import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promptRefusal, sameQuestion } from './asks.ts';

test('the same words asked again are another question, and a node that says no time is judged by the words', () => {
  const a = { tool: 'Bash', summary: 'ls', at: '2026-12-20T10:00:00.000Z' };
  assert.equal(sameQuestion(a, { ...a }), true);
  assert.equal(sameQuestion(a, { ...a, at: '2026-12-20T10:00:05.000Z' }), false);
  assert.equal(sameQuestion(a, { tool: 'Bash', summary: 'ls' }), true);
  assert.equal(sameQuestion(a, { ...a, summary: 'rm' }), false);
  assert.equal(sameQuestion(a, null), false);
});

test('no prompt goes to a session that asks something; a login takes its code', () => {
  assert.match(promptRefusal({ state: 'awaiting-permission' }) ?? '', /permission/);
  assert.match(promptRefusal({ state: 'gate', gate: 'trust' }) ?? '', /trust its folder/);
  assert.match(promptRefusal({ state: 'gate', gate: 'onboarding' }) ?? '', /setup screen/);
  for (const s of [{ state: 'gate', gate: 'login' }, { state: 'idle' }, { state: 'busy' }, { state: 'limited' }] as const) assert.equal(promptRefusal(s), null);
});
