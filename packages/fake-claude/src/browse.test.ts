// `browse <url>`: a page opened as Claude Code calls a tool of an MCP server (W-1, ADR-040). The `playwright` server of
// its --mcp-config is a stand-in here (a few lines that speak MCP over their stdin and write down what they were asked):
// started at the first call and once, asked after the call's PreToolUse hooks and never when one refused, and gone with
// fake-claude. The real `@playwright/mcp` with a real browser is the e2e suite's (packages/e2e/tests/browser.spec.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { hooksFor, MAIN, seed, settingsFor, sleep, start, tmp, waitHook } from './pty.testkit.ts';

/** A stdio MCP server: every message it gets goes to the file its environment names, a line each with its own pid; a page whose address holds `broken` fails. */
const SERVER = `
const fs = require('node:fs');
let buf = '';
const say = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
process.stdin.on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\\n')) >= 0;) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    fs.appendFileSync(process.env.STAND_IN_LOG, JSON.stringify({ pid: process.pid, cwd: process.cwd(), method: m.method, params: m.params }) + '\\n');
    if (m.method === 'initialize') say({ id: m.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'stand-in', version: '0' } } });
    else if (m.method === 'tools/call') say({ id: m.id, result: /broken/.test(m.params.arguments.url) ? { isError: true, content: [{ type: 'text', text: '### Error\\nError: net::ERR_CONNECTION_REFUSED\\nmore' }] } : { content: [{ type: 'text', text: 'Page URL: ' + m.params.arguments.url }] } });
  }
});
process.stdin.on('end', () => process.exit(0));
`;

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('W-1 AC-1: browse <url> waits for its PreToolUse hooks, starts the playwright server of its --mcp-config once, has it open the page, and the server ends with fake-claude', async () => {
  const configDir = tmp('fc-browse-');
  const cwd = tmp('fc-browsecwd-');
  seed(configDir, cwd);
  const script = path.join(configDir, 'stand-in-mcp.cjs'), record = path.join(configDir, 'stand-in.log');
  fs.writeFileSync(script, SERVER);
  const mcp = path.join(configDir, 'mcp.json');
  fs.writeFileSync(mcp, JSON.stringify({ mcpServers: { playwright: { command: process.execPath, args: [script], env: { STAND_IN_LOG: record } } } }));
  const asked = (): Array<{ pid: number; cwd: string; method: string; params: any }> => (fs.existsSync(record) ? fs.readFileSync(record, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  // The hook of the browser's tools alone, whose answer the test holds back: as Fleet's while the owner holds a browser.
  const held: string[] = [];
  let answer!: (o: object) => void;
  const hold = http.createServer((q, a) => {
    let body = '';
    q.on('data', (d) => { body += d; });
    q.on('end', () => { held.push(JSON.parse(body).tool_input.url); answer = (o) => a.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o)); });
  });
  await new Promise<void>((r) => hold.listen(0, '127.0.0.1', () => r()));
  const settings = settingsFor('browse');
  settings.hooks.PreToolUse.push({ matcher: '^mcp__playwright__.*', hooks: [{ type: 'http', url: `http://127.0.0.1:${(hold.address() as { port: number }).port}/hold`, timeout: 600 }] });
  settings.hooks.PostToolUseFailure = settings.hooks.PostToolUse;
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settings), '--mcp-config', mcp] });
  const until = async (what: string, is: () => boolean) => { for (let i = 0; i < 6000 && !is(); i++) await sleep(10); assert.ok(is(), what); };
  const said = async (n: number) => (await waitHook('browse', 'Stop', n))[n - 1].body.last_assistant_message;
  let pid = 0;
  try {
    await s.waitFor(MAIN);
    assert.deepEqual(asked(), [], 'no server before a tool of it is called');
    await s.type('browse http://127.0.0.1:1/first');
    await s.type('\r');
    await until('the hook is asked', () => held.length === 1);
    await sleep(300); // what must not happen: the server asked before the hook answered
    assert.deepEqual(asked(), [], 'the call waits for its hook');
    answer({});
    assert.equal(await said(1), 'Opened http://127.0.0.1:1/first');
    await s.waitFor(/playwright - browser_navigate \(MCP\)\(url: "http:\/\/127\.0\.0\.1:1\/first"\)/);
    const first = asked();
    assert.deepEqual(first.map((m) => m.method), ['initialize', 'notifications/initialized', 'tools/call']);
    assert.deepEqual(first[2].params, { name: 'browser_navigate', arguments: { url: 'http://127.0.0.1:1/first' } });
    assert.equal(first[0].cwd, cwd, 'started in the session\'s folder');
    pid = first[0].pid;
    const post = hooksFor('browse', 'PostToolUse').map((h) => h.body);
    assert.deepEqual(post.map((b) => [b.tool_name, b.tool_input, b.tool_response]), [['mcp__playwright__browser_navigate', { url: 'http://127.0.0.1:1/first' }, [{ type: 'text', text: 'Page URL: http://127.0.0.1:1/first' }]]]);

    // A second call: the same server, not started again. One the hook refuses never reaches it.
    await s.type('browse http://127.0.0.1:1/second');
    await s.type('\r');
    await until('the hook is asked again', () => held.length === 2);
    answer({});
    assert.equal(await said(2), 'Opened http://127.0.0.1:1/second');
    await s.type('browse http://127.0.0.1:1/third');
    await s.type('\r');
    await until('and a third time', () => held.length === 3);
    answer({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'the owner holds the browser' } });
    assert.equal(await said(3), 'Denied mcp__playwright__browser_navigate: the owner holds the browser');
    // A page the tool cannot open: the failure's hook, and its first line.
    await s.type('browse http://127.0.0.1:1/broken');
    await s.type('\r');
    await until('and a fourth', () => held.length === 4);
    answer({});
    assert.equal(await said(4), 'Could not open http://127.0.0.1:1/broken: Error: net::ERR_CONNECTION_REFUSED more', 'the reason itself, not the heading over it');
    assert.deepEqual(hooksFor('browse', 'PostToolUseFailure').filter((h) => h.body.hook_event_name === 'PostToolUseFailure').map((h) => [h.body.tool_name, h.body.error]), [['mcp__playwright__browser_navigate', '### Error\nError: net::ERR_CONNECTION_REFUSED\nmore']]);
    const all = asked();
    assert.deepEqual(all.map((m) => [m.pid, m.method, m.params?.arguments?.url]), [[pid, 'initialize', undefined], [pid, 'notifications/initialized', undefined], [pid, 'tools/call', 'http://127.0.0.1:1/first'], [pid, 'tools/call', 'http://127.0.0.1:1/second'], [pid, 'tools/call', 'http://127.0.0.1:1/broken']]);
    assert.equal(hooksFor('browse', 'PostToolUse').length, 2, 'neither the refused call nor the failed one tells PostToolUse');
    assert.ok(alive(pid), 'the server runs while fake-claude does');
  } finally { await s.kill(); hold.close(); hold.closeAllConnections(); }
  // The server's own pid, which it wrote itself: gone once fake-claude is.
  await until('the server ended with fake-claude', () => !alive(pid));
});

test('browse without a playwright server in --mcp-config, and with --tools "": the first says so, the second is only words', async () => {
  const configDir = tmp('fc-nobrowse-');
  const cwd = tmp('fc-nobrowsecwd-');
  seed(configDir, cwd);
  const s = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('nobrowse'))] });
  try {
    await s.waitFor(MAIN);
    await s.type('browse http://127.0.0.1:1/');
    await s.type('\r');
    assert.equal((await waitHook('nobrowse', 'Stop'))[0].body.last_assistant_message, 'Could not open http://127.0.0.1:1/: no MCP server named playwright in --mcp-config');
  } finally { await s.kill(); }
  const sealed = start({ cwd, configDir, args: ['--settings', JSON.stringify(settingsFor('sealed-browse')), '--tools', ''] });
  try {
    await sealed.waitFor(MAIN);
    await sealed.type('browse http://127.0.0.1:1/');
    await sealed.type('\r');
    assert.equal((await waitHook('sealed-browse', 'Stop'))[0].body.last_assistant_message, 'Echo: browse http://127.0.0.1:1/');
    assert.deepEqual(hooksFor('sealed-browse', 'PreToolUse'), []);
  } finally { await sealed.kill(); }
});
