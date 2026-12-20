import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_FROM_FLEET, type FleetEvent } from '@fleet/protocol';
import { conversationTaint, gateModeOf, lowest, supervisorVerdict, toolIntegrity } from './supervisor-gate.ts';

const ev = (kind: string, data: Record<string, unknown> = {}) => ({ kind, data }) as unknown as FleetEvent;
const fresh = ev('hook.SessionStart', { source: 'startup' });
const read = (tool: string) => ev('hook.PostToolUse', { tool });

test('toolIntegrity: fleet tools that act steer nothing; kept facts count through the hub memory.read event; the rest, other servers and the unknown are untrusted', () => {
  assert.equal(toolIntegrity('mcp__fleet__fleet_send_prompt'), 'principal');
  assert.equal(toolIntegrity('TodoWrite'), 'principal');
  assert.equal(toolIntegrity('mcp__fleet__memory_facts'), 'principal', 'counted by the hub when it served them');
  for (const t of ['mcp__fleet__fleet_read_screen', 'mcp__fleet__fleet_last_message', 'mcp__fleet__fleet_status', 'mcp__fleet__memory_search', 'mcp__fleet__gemini_search', 'WebFetch', 'Bash', 'mcp__evil__memory_facts', 'mcp__x__fleet_kill']) {
    assert.equal(toolIntegrity(t), 'untrusted', t);
  }
});

test('workstream tools: those that write steer nothing, those that return words count as read (A-21)', () => {
  for (const t of ['open', 'add', 'next', 'close', 'reopen']) assert.equal(toolIntegrity(`mcp__fleet__fleet_workstream_${t}`), 'principal', t);
  for (const t of ['mcp__fleet__fleet_workstreams', 'mcp__fleet__fleet_workstream']) assert.equal(toolIntegrity(t), 'untrusted', t);
});

test('outside events: reading them counts as outside text, deciding one steers nothing (ADR-020)', () => {
  assert.equal(toolIntegrity('mcp__fleet__fleet_events'), 'untrusted');
  assert.equal(conversationTaint([fresh, read('mcp__fleet__fleet_events')]), 'untrusted');
  assert.equal(conversationTaint([fresh, read('mcp__fleet__fleet_event_triage')]), 'principal');
});

test('conversationTaint: prompts never reset it; only a fresh start does; what was read stays read', () => {
  assert.equal(conversationTaint([fresh]), 'principal');
  assert.equal(conversationTaint([fresh, ev('hook.UserPromptSubmit'), read('mcp__fleet__fleet_kill')]), 'principal');
  // The reviewer's case: a planted instruction read, then the owner's «go on» or the hub's auto-rotate «continue».
  assert.equal(conversationTaint([fresh, ev('hook.UserPromptSubmit'), read('mcp__fleet__fleet_read_screen'), ev('hook.Stop'), ev('hook.UserPromptSubmit')]), 'untrusted');
  assert.equal(conversationTaint([fresh, read('mcp__fleet__fleet_read_screen'), ev('hook.SessionStart', { source: 'resume' })]), 'untrusted', 'a resume keeps the context');
  assert.equal(conversationTaint([fresh, read('mcp__fleet__fleet_read_screen'), ev('hook.SessionStart', { source: 'compact' })]), 'untrusted', 'so does a compaction');
  assert.equal(conversationTaint([read('mcp__fleet__fleet_read_screen'), ev('hook.SessionStart', { source: 'clear' }), ev('hook.UserPromptSubmit')]), 'principal', '/clear empties it');
  assert.equal(conversationTaint([fresh, ev('hook.PostToolUseFailure', { tool: 'WebFetch' })]), 'untrusted', 'what a failed tool answered was read too');
  assert.equal(conversationTaint([fresh, ev('hook.PostToolUseFailure', { tool: 'mcp__fleet__fleet_kill' })]), 'principal');
  const note = ev('hook.UserPromptSubmit', { prompt: `${NOTE_FROM_FLEET}a release is live` });
  assert.equal(conversationTaint([fresh, note]), 'untrusted', 'Fleet\'s note quotes commit subjects and what a build printed, as fleet_status does');
  const served = (floor: string) => ev('memory.read', { floor });
  assert.equal(conversationTaint([fresh, served('model'), read('mcp__fleet__memory_facts')]), 'model');
  assert.equal(conversationTaint([fresh, served('untrusted'), read('mcp__fleet__memory_facts')]), 'untrusted', 'a fact kept from an untrusted conversation carries it on');
  assert.equal(conversationTaint([fresh, served('nonsense')]), 'untrusted', 'an unreadable floor fails closed');
  assert.equal(conversationTaint([ev('hook.UserPromptSubmit')]), 'untrusted', 'no start in sight');
  assert.equal(conversationTaint([]), 'untrusted');
});

test('supervisorVerdict and helpers: the harness rule performs from model or better and holds from untrusted', () => {
  assert.deepEqual(supervisorVerdict('prompt', 'principal'), { decision: 'perform', why: 'allowed' });
  assert.deepEqual(supervisorVerdict('kill', 'model'), { decision: 'perform', why: 'allowed' });
  assert.deepEqual(supervisorVerdict('prompt', 'untrusted'), { decision: 'hold', why: 'tainted' });
  assert.equal(lowest(['principal', 'model', 'principal']), 'model');
  assert.equal(lowest([]), 'principal');
  assert.equal(gateModeOf('off'), 'off');
  assert.equal(gateModeOf(undefined), 'shadow');
  assert.equal(gateModeOf('enforce'), 'shadow', 'enforcing is not built yet: anything else is shadow');
});
