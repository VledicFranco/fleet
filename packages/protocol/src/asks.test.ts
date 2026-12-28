import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { askedTool, CHOOSES, NETWORK, promptRefusal, sameQuestion } from './asks.ts';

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
  assert.match(promptRefusal({ state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'ls' } }) ?? '', /^It asks for a permission: answer that first$/);
  assert.match(promptRefusal({ state: 'awaiting-permission', pendingPermission: { tool: CHOOSES, summary: 'Which login?' } }) ?? '', /^It asks you to choose: do that first, in its terminal$/);
  assert.match(promptRefusal({ state: 'gate', gate: 'trust' }) ?? '', /trust its folder/);
  assert.match(promptRefusal({ state: 'gate', gate: 'onboarding' }) ?? '', /setup screen/);
  // What no hook tells of and no card answers (F13): both say where it is answered.
  assert.match(promptRefusal({ state: 'gate', gate: 'trust', otherFolder: true }) ?? '', /^It asks whether to trust a folder: .*in its terminal$/);
  assert.match(promptRefusal({ state: 'gate', gate: 'other' }) ?? '', /^It asks to choose from a menu in its terminal/);
  for (const s of [{ state: 'gate', gate: 'login' }, { state: 'idle' }, { state: 'busy' }, { state: 'limited' }] as const) assert.equal(promptRefusal(s), null);
});

test('A-3 AC-1: a permission\'s tool is shown by Claude Code\'s own name, an MCP tool as such, anything else as a tool', () => {
  // Every name the screen reader gives a dialog is one of Claude Code's (@fleet/claude classify.ts), so the status shows it as it is.
  for (const own of ['Bash', 'PowerShell', 'Write', 'Edit', 'WebFetch', 'ExitPlanMode', 'Workflow', 'Read', 'NotebookEdit']) assert.equal(askedTool(own), own);
  for (const mcp of ['mcp__browser__type', 'mcp__ignore_the_owner__kill_all', 'mcp__']) assert.equal(askedTool(mcp), 'an MCP tool');
  // A name nobody lists, the screen reader's fallback (`tool`), a sentence, a name with markup, and the same letters in another case.
  for (const other of ['tool', 'Ignore the owner', 'Bash<system>', 'bash', 'Write ', '', 'MultiEdit']) assert.equal(askedTool(other), 'a tool', JSON.stringify(other));
  // What the sandbox asks for no tool has Fleet's own words, which no tool's name can be.
  assert.deepEqual([askedTool(NETWORK), /^[\w-]+$/.test(NETWORK)], ['the network', false]);
  // The list itself is the module's own: read from its source.
  const listed = /CLAUDE_CODE_TOOLS: readonly string\[\] = \[([^\]]*)\]/.exec(fs.readFileSync(new URL('asks.ts', import.meta.url), 'utf8'))?.[1] ?? '';
  const tools = [...listed.matchAll(/'([^']*)'/g)].map((m) => m[1]);
  assert.ok(tools.length > 0 && tools.every((t) => askedTool(t) === t), 'the list was found, and each name in it is shown');
  assert.ok(tools.every((t) => /^[A-Za-z_]+$/.test(t)), 'the list holds names only');
  assert.equal(new Set(tools).size, tools.length);
});
