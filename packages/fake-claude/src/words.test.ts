// What Claude writes, told as it is written (MessageDisplay): each answer before its Stop, and a turn that a test wrote, with words between its steps. Through a real PTY.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hooksFor, MAIN, seed, settingsFor, start, tmp, waitHook } from './pty.testkit.ts';

type Told = { message_id: string; index: number; final: boolean; delta: string };
const session = (tag: string, answers: object) => {
  const configDir = tmp(`fc-${tag}-`), cwd = tmp(`fc-${tag}cwd-`);
  seed(configDir, cwd);
  return { cwd, s: start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor(tag))], env: { FAKE_CLAUDE_ANSWERS: JSON.stringify(answers) } }) };
};
const order = (tag: string) => hooksFor(tag).map((h) => h.body).filter((b) => /^(MessageDisplay|PreToolUse|PostToolUse|Stop)$/.test(b.hook_event_name)).map((b) => `${b.hook_event_name} ${b.delta ?? b.tool_name ?? b.last_assistant_message}`);

test('an answer is told a paragraph at a time, a code block in one piece, before its Stop, and its parts joined are what Stop says', async () => {
  const answer = '# Tides\n\nThe moon pulls.\n\n```\na\n\nb\n```\n\nThat is all.', { s } = session('tells', { tides: answer });
  try {
    await s.waitFor(MAIN);
    await s.type('tides');
    await s.type('\r');
    const [stop] = await waitHook('tells', 'Stop'), told = hooksFor('tells', 'MessageDisplay').map((h) => h.body as Told);
    assert.deepEqual(told.map((b) => [b.index, b.final, b.delta]), [[0, false, '# Tides\n\n'], [1, false, 'The moon pulls.\n\n'], [2, false, '```\na\n\nb\n```\n\n'], [3, true, 'That is all.']]);
    assert.equal(told.map((b) => b.delta).join(''), stop.body.last_assistant_message);
    assert.equal(new Set(told.map((b) => b.message_id)).size, 1);
    assert.match(order('tells').at(-1)!, /^Stop/);
  } finally { await s.kill(); }
});

test('a turn step by step: words between its calls, calls told before the words that precede them, a wait for a file, and Esc, which no hook tells', async () => {
  const { s, cwd } = session('steps', { tries: ['refuse Bash', 'say No.'], helps: ['helper It is done.', 'say Sent.'], 'It is done': 'Good.', crossed: ['use Read', 'cross Done.'], work: ['say Look.', 'use Read', 'say Write.', 'early Bash Edit', 'write Half', 'wait go', 'say  and half.'], stay: ['write Half', 'wait never'] });
  try {
    await s.waitFor(MAIN);
    await s.type('work');
    await s.type('\r');
    await waitHook('steps', 'MessageDisplay', 3);
    assert.deepEqual(order('steps'), ['MessageDisplay Look.', 'PreToolUse Read', 'PostToolUse Read', 'PreToolUse Bash', 'PreToolUse Edit', 'MessageDisplay Write.', 'PostToolUse Bash', 'PostToolUse Edit', 'MessageDisplay Half']);
    fs.writeFileSync(path.join(cwd, 'go'), '');
    assert.equal((await waitHook('steps', 'Stop'))[0].body.last_assistant_message, 'Half and half.');
    const ids = (kind: string) => hooksFor('steps', kind).map((h) => h.body.tool_use_id);
    assert.deepEqual([new Set(ids('PreToolUse')).size, ids('PostToolUse')], [3, ids('PreToolUse')], 'the end of a call names it');
    await s.type('crossed');
    await s.type('\r');
    await waitHook('steps', 'MessageDisplay', 5);
    assert.deepEqual(order('steps').slice(-2), ['Stop Done.', 'MessageDisplay Done.'], 'its last words can come after the end');
    await s.type('helps');
    await s.type('\r');
    await waitHook('steps', 'Stop', 4);
    assert.deepEqual(hooksFor('steps', 'UserPromptSubmit').slice(-2).map((h) => h.body.prompt), ['helps', '<agent-message from="a1">\n[Subagent hand-back] The report follows:\n  It is done.\n</agent-message>'], 'a turn begins by itself');
    await s.type('tries');
    await s.type('\r');
    await waitHook('steps', 'Stop', 5);
    assert.deepEqual([order('steps').slice(-3), hooksFor('steps', 'PostToolBatch').map((h) => h.body.tool_calls.length)], [['PreToolUse Bash', 'MessageDisplay No.', 'Stop No.'], [1, 2, 1, 1]], 'only the end of all that were made together tells of a refused one');
    const prompts = hooksFor('steps').map((h) => h.body).filter((b) => b.hook_event_name !== 'SessionStart').map((b) => b.prompt_id);
    assert.deepEqual([new Set(prompts).size, prompts.every(Boolean)], [5, true], 'each hook names the prompt it is on');
    await s.type('stay');
    await s.type('\r');
    await waitHook('steps', 'MessageDisplay', 9);
    await s.type('\x1b');
    await s.waitFor(/Interrupted/);
    await s.waitFor(MAIN);
    assert.equal(hooksFor('steps', 'Stop').length, 5);
  } finally { await s.kill(); }
});
