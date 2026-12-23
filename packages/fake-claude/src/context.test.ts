// What a SessionStart hook tells fake-claude's conversation (tui/context.mjs), as Claude Code keeps it: across a /clear, a
// /compact and a resume, and whole up to 10,000 characters. Driven through a real PTY as the node does (pty.testkit.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hooksFor, MAIN, seed, settingsFor, start, tmp, waitHook } from './pty.testkit.ts';

/** A SessionStart command hook that answers with `told: <source>` as Claude Code's hooks do, once `gate` (a file) is gone. */
function contextHook(dir: string, gate = path.join(dir, 'no-gate')): string {
  const file = path.join(dir, 'context-hook.mjs');
  fs.writeFileSync(file, `import fs from 'node:fs';
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
while (fs.existsSync(${JSON.stringify(gate)})) await new Promise((r) => setTimeout(r, 10));
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'told: ' + input.source } }));`);
  return `'${process.execPath}' '${file}'`;
}

test('what a SessionStart hook adds is known to the conversation, is gone with a /clear or a /compact, and comes back with a resume', async () => {
  const configDir = tmp('fc-ctx-');
  const cwd = tmp('fc-ctxcwd-');
  const id = 'c0ffee00-0000-4000-8000-0000000000c1';
  seed(configDir, cwd);
  const gate = path.join(configDir, 'gate');
  fs.writeFileSync(gate, '');
  const settings = settingsFor('ctx');
  settings.hooks.SessionStart.push({ hooks: [{ type: 'command', command: contextHook(configDir, gate) }] });
  const file = path.join(configDir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify(settings));
  const asks = async (s: ReturnType<typeof start>, n: number) => {
    await s.type('context');
    await s.type('\r');
    return (await waitHook('ctx', 'Stop', n))[n - 1].body.last_assistant_message as string;
  };
  const s = start({ cwd, configDir, args: ['--session-id', id, '--settings', file] });
  try {
    await waitHook('ctx', 'SessionStart');
    await s.type('context');
    await s.type('\r');
    assert.equal(hooksFor('ctx', 'UserPromptSubmit').length, 0, 'a prompt waits for the hooks of the start');
    fs.rmSync(gate);
    assert.equal((await waitHook('ctx', 'Stop'))[0].body.last_assistant_message, 'told: startup');

    await s.type('/clear');
    await s.type('\r');
    assert.equal(await asks(s, 2), 'told: clear');
    const [first, second] = hooksFor('ctx', 'SessionStart').map((h) => h.body);
    assert.deepEqual([first.source, second.source, first.session_id], ['startup', 'clear', id]);
    assert.equal(hooksFor('ctx', 'SessionEnd')[0].body.reason, 'clear');
    assert.equal(hooksFor('ctx', 'SessionEnd')[0].body.session_id, id);
    assert.notEqual(second.session_id, id, 'a conversation of its own');
    assert.notEqual(second.transcript_path, first.transcript_path);
    assert.ok(fs.existsSync(first.transcript_path), 'the old one can still be resumed');
    // The Stop came by HTTP; the screen comes through the terminal, and may not be there yet.
    await s.waitFor(/⏺ told: clear[\s\S]*^ {2}\? for shortcuts$/m);
    assert.doesNotMatch(s.screen(), /told: startup/);

    await s.type('/compact');
    await s.type('\r');
    assert.equal(await asks(s, 3), 'told: compact');
    assert.equal(hooksFor('ctx', 'SessionStart')[2].body.session_id, second.session_id, 'the same conversation');
    await s.kill();

    const r = start({ cwd, configDir, args: ['--resume', second.session_id, '--settings', file] });
    try {
      assert.equal(await asks(r, 4), 'told: compact\ntold: resume', 'the transcript keeps what it was told since the compaction');
      const resumed = hooksFor('ctx', 'SessionStart')[3].body;
      assert.equal(resumed.source, 'resume');
      assert.ok(Number.isInteger(resumed.seconds_since_last_response) && resumed.seconds_since_last_response >= 0);
    } finally { await r.kill(); }
  } finally { await s.kill(); }
});

test('a hook\'s text of 10,000 characters arrives whole; a longer one as a file and its first 2,000; a failed hook, or one past its own time, adds nothing', async () => {
  const configDir = tmp('fc-big-');
  const cwd = tmp('fc-bigcwd-');
  seed(configDir, cwd);
  const settings = settingsFor('big');
  const prints = (letter: string, n: number, code = 0) => ({ hooks: [{ type: 'command', command: `'${process.execPath}' -e 'process.stdout.write("${letter}".repeat(${n})); process.exitCode = ${code}'` }] });
  // Its `timeout` alone cuts a hook (its default is minutes, as Claude Code's): what a busy computer started late is not lost.
  const after = (s: number, says: string, own = {}) => ({ hooks: [{ type: 'command', command: `cat >/dev/null; sleep ${s}; echo ${says}`, ...own }] });
  settings.hooks.SessionStart.push(prints('a', 10_000), prints('b', 10_001), prints('c', 5, 1), after(3, 'ddddd', { timeout: 0.2 }), after(6, 'eeeee'));
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settings)] });
  try {
    await s.waitFor(MAIN);
    await s.type('context');
    await s.type('\r');
    const told = (await waitHook('big', 'Stop'))[0].body.last_assistant_message as string;
    const count = (letter: string) => (told.match(new RegExp(`${letter}{50,}`, 'g')) ?? []).map((x) => x.length);
    assert.deepEqual([count('a'), count('b'), ...['ccccc', 'ddddd', 'eeeee'].map((x) => told.includes(x))], [[10_000], [2000], false, false, true]);
    const saved = told.match(/saved to (\S+\.txt)/)![1];
    assert.equal(fs.readFileSync(saved, 'utf8').length, 10_001);
  } finally { await s.kill(); }
});
