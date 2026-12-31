// An account whose plan has ended or is unpaid (`refused` in .fake-usage.json, ADR-NNN): what a turn on it does, and what `/usage` shows. Driven through a real PTY as the node does (pty.testkit.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hooksFor, MAIN, seed, settingsFor, start, tmp, waitHook } from './pty.testkit.ts';

test('PLAN-ENDED: a refused plan: the turn begins, ends as StopFailure with the refusal and no Stop, and /usage has no figures; paid for, the next one goes through', async () => {
  const configDir = tmp('fc-refused-'), cwd = tmp('fc-refusedcwd-');
  seed(configDir, cwd, { weekPct: 5, sessionPct: 5, refused: true });
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('refused'))] });
  try {
    await s.waitFor(MAIN);
    await s.type('do some work');
    await s.type('\r');
    await s.waitFor(/⎿ \u00a0Claude Code can't use your Claude subscription, usually because/);
    const [failed] = await waitHook('refused', 'StopFailure');
    assert.match(failed.body.last_assistant_message, /^Claude Code can't use your Claude subscription, .* past due · Pay or renew at https:/);
    assert.deepEqual([hooksFor('refused', 'UserPromptSubmit').length, hooksFor('refused', 'Stop').length], [1, 0]);
    await s.type('/usage');
    await s.type('\r');
    await s.waitFor(/No usage to show/);
    assert.doesNotMatch(s.screen(), /% used/);
    await s.type('\x1b');
    seed(configDir, cwd, { weekPct: 5, sessionPct: 5 });
    await s.type('again');
    await s.type('\r');
    await waitHook('refused', 'Stop');
  } finally { await s.kill(); }
});
