import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent } from '@fleet/protocol';
import { gateModeOf, supervisorVerdict, toolIntegrity, toolName, turnTaint } from './supervisor-gate.ts';

const ev = (kind: string, tool?: string) => ({ kind, data: tool ? { tool } : {} }) as unknown as FleetEvent;

test('toolName and toolIntegrity: acting tools steer nothing, kept facts are model text, the rest (and the unknown) is untrusted', () => {
  assert.equal(toolName('mcp__fleet__fleet_kill'), 'fleet_kill');
  assert.equal(toolName('WebFetch'), 'WebFetch');
  assert.equal(toolIntegrity('mcp__fleet__fleet_send_prompt'), 'principal');
  assert.equal(toolIntegrity('mcp__fleet__memory_facts'), 'model');
  for (const t of ['mcp__fleet__fleet_read_screen', 'mcp__fleet__fleet_last_message', 'mcp__fleet__memory_search', 'mcp__fleet__gemini_search', 'WebFetch', 'Bash', 'mcp__other__whatever']) {
    assert.equal(toolIntegrity(t), 'untrusted', t);
  }
});

test('turnTaint: from the last prompt, the lowest tool result; no prompt in sight is untrusted', () => {
  assert.equal(turnTaint([ev('hook.UserPromptSubmit')]), 'principal');
  assert.equal(turnTaint([ev('hook.UserPromptSubmit'), ev('hook.PostToolUse', 'mcp__fleet__memory_facts')]), 'model');
  assert.equal(turnTaint([ev('hook.UserPromptSubmit'), ev('hook.PostToolUse', 'mcp__fleet__fleet_read_screen'), ev('hook.PostToolUse', 'mcp__fleet__fleet_kill')]), 'untrusted');
  assert.equal(turnTaint([ev('hook.PostToolUse', 'mcp__fleet__fleet_read_screen'), ev('hook.UserPromptSubmit'), ev('hook.PreToolUse', 'Bash')]), 'principal', 'a new prompt starts a new turn; a call not yet answered reads nothing');
  assert.equal(turnTaint([ev('hook.PostToolUse', 'mcp__fleet__fleet_kill')]), 'untrusted');
  assert.equal(turnTaint([]), 'untrusted');
});

test('supervisorVerdict: the harness rule performs from a model-or-better turn and holds from an untrusted one', () => {
  assert.deepEqual(supervisorVerdict('prompt', 'principal'), { decision: 'perform', why: 'allowed' });
  assert.deepEqual(supervisorVerdict('kill', 'model'), { decision: 'perform', why: 'allowed' });
  assert.deepEqual(supervisorVerdict('prompt', 'untrusted'), { decision: 'hold', why: 'tainted' });
  assert.equal(gateModeOf('off'), 'off');
  assert.equal(gateModeOf(undefined), 'shadow');
  assert.equal(gateModeOf('enforce'), 'shadow', 'enforcing is not built yet: anything else is shadow');
});
