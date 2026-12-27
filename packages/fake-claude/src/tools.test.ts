// A tool's call and its hooks, as Claude Code runs them (https://code.claude.com/docs/en/hooks): which hooks a `matcher` asks, that the call waits for
// them, and that one which answers deny stops it. Through a real PTY, as fake-claude.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { hooksFor, MAIN, seed, settingsFor, sleep, start, tmp, waitHook } from './pty.testkit.ts';

test('a tool waits for its PreToolUse hooks, a hook with a matcher is asked only for its tools, and one that answers deny stops the call with its reason', async () => {
  const configDir = tmp('fc-deny-');
  const cwd = tmp('fc-denycwd-');
  seed(configDir, cwd);
  // A second PreToolUse hook, of one server's tools alone, whose answer the test holds back: as Fleet's for a session's browser (ADR-040).
  const asked: string[] = [];
  let answer!: (o: object) => void;
  const hold = http.createServer((q, a) => {
    let body = '';
    q.on('data', (d) => { body += d; });
    q.on('end', () => { asked.push(JSON.parse(body).tool_name); answer = (o) => a.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o)); });
  });
  await new Promise<void>((r) => hold.listen(0, '127.0.0.1', () => r()));
  const settings = settingsFor('deny');
  settings.hooks.PreToolUse.push({ matcher: '^mcp__playwright__.*', hooks: [{ type: 'http', url: `http://127.0.0.1:${(hold.address() as { port: number }).port}/hold`, timeout: 600 }] });
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settings)] });
  const until = async (is: () => boolean) => { for (let i = 0; i < 6000 && !is(); i++) await sleep(10); assert.ok(is()); };
  try {
    await s.waitFor(MAIN);
    await s.type('use Bash');
    await s.type('\r');
    assert.equal((await waitHook('deny', 'Stop'))[0].body.last_assistant_message, 'Used Bash');
    assert.deepEqual(asked, [], 'another tool: the hook with the matcher is not asked');
    await s.type('use mcp__playwright__browser_navigate');
    await s.type('\r');
    await until(() => asked.length === 1);
    await sleep(300); // what must not happen: the tool running before its hook answered
    assert.deepEqual(hooksFor('deny', 'PostToolUse').map((h) => h.body.tool_name), ['Bash'], 'the call waits for the hook');
    answer({});
    assert.equal((await waitHook('deny', 'Stop', 2))[1].body.last_assistant_message, 'Used mcp__playwright__browser_navigate');
    await s.type('use mcp__playwright__browser_click');
    await s.type('\r');
    await until(() => asked.length === 2);
    answer({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'the owner holds the browser' } });
    assert.equal((await waitHook('deny', 'Stop', 3))[2].body.last_assistant_message, 'Denied mcp__playwright__browser_click: the owner holds the browser');
    assert.deepEqual(hooksFor('deny', 'PostToolUse').map((h) => h.body.tool_name), ['Bash', 'mcp__playwright__browser_navigate'], 'a denied call did not run');
  } finally { await s.kill(); hold.close(); hold.closeAllConnections(); }
});
