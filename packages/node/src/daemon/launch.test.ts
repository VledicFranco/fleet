// A supervisor's launch extras (the fleet MCP server with the hub URL and API token, the charter, only mcp__fleet
// allowed without asking), a plain charter alone, nothing at all; the revive guards and a spawn's, in their order; and a
// session's browser and vault grant (ADR-010) resolved into its MCP config, prompt and environment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { SessionInfo } from '@fleet/protocol';
import { HOLD_HOOK_TIMEOUT_S } from '../browser/index.ts';
import { JOIN_TOUCHED, launchExtras, newSessionInfo, profileHolder, resolveLaunch, reviveRefusal, spawnRefusal, vaultPrompt, vaultUrlFor, workerBegun } from './launch.ts';
import { currentExtras } from './extras.ts';

const cmd = { node: '/bin/node', tsx: 'file:///tsx', main: '/mcp/main.ts' };

test('launch extras: the fleet MCP server for a supervisor, its tools loaded with her conversation (A-17: never behind ToolSearch), a charter alone, or nothing', () => {
  const sup = launchExtras({ mcp: { hubUrl: 'http://hub', apiToken: 'tok-2' }, appendSystemPrompt: '<identity>' }, cmd);
  assert.deepEqual(sup, {
    mcpConfig: { mcpServers: { fleet: { command: '/bin/node', args: ['--import', 'file:///tsx', '/mcp/main.ts'], env: { FLEET_HUB_URL: 'http://hub', FLEET_API_TOKEN: 'tok-2' }, alwaysLoad: true } } },
    appendSystemPrompt: '<identity>', allowedTools: ['mcp__fleet'],
  });
  assert.deepEqual(launchExtras({ appendSystemPrompt: 'be brief' }, cmd), { appendSystemPrompt: 'be brief' });
  assert.equal(launchExtras({}, cmd), undefined);
});

test('a supervisor saved before her tools loaded with her conversation gets them so at her next start (A-17)', () => {
  const saved = { mcpConfig: { mcpServers: { fleet: { command: '/old/node', args: ['/old/main.ts'], env: { FLEET_HUB_URL: 'http://hub', FLEET_API_TOKEN: 't' } } } } };
  const fleet = (currentExtras(saved)!.mcpConfig as { mcpServers: { fleet: { alwaysLoad?: boolean; env: object } } }).mcpServers.fleet;
  assert.deepEqual([fleet.alwaysLoad, fleet.env], [true, { FLEET_HUB_URL: 'http://hub', FLEET_API_TOKEN: 't' }]);
});

test('Lysica keeps no notes outside Fleet: Claude Code\'s own memory is off for her, and stays as it was for a worker (A-17)', () => {
  const env = (x: Parameters<typeof launchExtras>[0]) => resolveLaunch(launchExtras(x, cmd) ?? {}, pw).env.CLAUDE_CODE_DISABLE_AUTO_MEMORY;
  assert.equal(env({ mcp: { hubUrl: 'http://hub', apiToken: 't' } }), '1');
  assert.equal(env({ browser: { profile: null } }), undefined);
  assert.equal(env({}), undefined);
});

test('revive guards: shutting down, role, login, no room on the computer; otherwise allowed', () => {
  const info = { role: 'supervisor' } as SessionInfo;
  const ok = { info, accountName: 'main', accountStatus: 'ready', shuttingDown: false, noRoom: null };
  assert.equal(reviveRefusal(ok), null);
  assert.equal(reviveRefusal({ ...ok, shuttingDown: true }), 'node is shutting down');
  assert.match(reviveRefusal({ ...ok, info: { role: 'login' } as SessionInfo }) ?? '', /only worker\/supervisor/);
  assert.equal(reviveRefusal({ ...ok, accountStatus: 'needs-login' }), 'account main needs login');
  assert.equal(reviveRefusal({ ...ok, noRoom: 'node session cap reached (8)' }), 'node session cap reached (8)');
});

test('N-7 AC-1: the same refusal is checked before and after git works: shutting down, the account, its login, no room, a profile in use, a worktree being removed', () => {
  // One pure rule, asked twice by a spawn that makes a worktree: what changed while git worked refuses it the second time.
  const p = { accountId: 'acc_1', role: 'worker' as const, browser: { profile: 'wa' } };
  const ok = { account: { name: 'main', status: 'ready' }, shuttingDown: false, noRoom: null };
  assert.equal(spawnRefusal(p, ok), null);
  assert.equal(spawnRefusal(p, { ...ok, shuttingDown: true, account: null }), 'node is shutting down', 'first of all');
  assert.equal(spawnRefusal(p, { ...ok, account: null }), 'no account acc_1', 'removed meanwhile');
  assert.equal(spawnRefusal(p, { ...ok, account: { name: 'main', status: 'needs-login' } }), 'account main needs login');
  assert.equal(spawnRefusal(p, { ...ok, noRoom: 'node session cap reached (1)' }), 'node session cap reached (1)');
  assert.equal(spawnRefusal(p, { ...ok, profileHeldBy: 'one' }), 'browser profile wa is in use by session one');
  assert.equal(spawnRefusal(p, { ...ok, settling: '/w/repo/.claude/worktrees/one-1a2b3c4d' }), 'its folder is inside the worktree /w/repo/.claude/worktrees/one-1a2b3c4d, which is being removed');
  // A login or a probe needs neither a logged-in account nor a free place; nothing starts in a worktree being removed.
  for (const role of ['login', 'probe'] as const) {
    assert.equal(spawnRefusal({ ...p, role, browser: undefined }, { ...ok, account: { name: 'main', status: 'needs-login' }, noRoom: 'node session cap reached (1)' }), null, role);
  }
  assert.match(spawnRefusal({ ...p, role: 'probe' }, { ...ok, settling: '/w/x' }) ?? '', /being removed/);
  // ADR-040 §6: a browser the owner has held is not joined by a start with the supervisor's words, also when that was not so before git worked; the owner's own start joins it.
  const join = { ...p, browser: { profile: null, join: 's1' } };
  assert.equal(spawnRefusal({ ...join, by: 'supervisor' }, { ...ok, joinTouched: true }), JOIN_TOUCHED);
  assert.equal(spawnRefusal({ ...join, by: 'supervisor' }, { ...ok, joinTouched: false }), null);
  assert.equal(spawnRefusal(join, { ...ok, joinTouched: true }), null);
});

const pw = (b: { profile: string | null }) => ({ command: '/bin/node', args: ['/pw/cli.js', ...(b.profile ? ['--user-data-dir', `/data/browser-profiles/${b.profile}`] : ['--isolated'])], env: { PWTEST_SERVER_REGISTRY: '/data/sessions/s/browser' } });

test('a resolved launch: the browser joins the fleet server, the vault paragraph follows the charter, the grant is env', () => {
  const vault = { token: 'tok', names: ['A', 'B'] };
  const url = 'http://hub/api/vault/session';
  const sup = launchExtras({ mcp: { hubUrl: 'http://hub', apiToken: 'tok-2' }, appendSystemPrompt: '<identity>', browser: { profile: 'wa' }, vault }, cmd)!;
  assert.deepEqual(sup.browser, { profile: 'wa' });
  assert.deepEqual(sup.vault, vault);
  const r = resolveLaunch(sup, pw, url, true);
  assert.deepEqual(Object.keys((r.mcpConfig as { mcpServers: object }).mcpServers), ['fleet', 'playwright']);
  assert.deepEqual(r.allowedTools, ['mcp__fleet', 'mcp__playwright']);
  assert.equal(r.appendSystemPrompt, `<identity>\n\n${vaultPrompt(['A', 'B'])}`);
  assert.deepEqual(r.env, { FLEET_VAULT_URL: url, FLEET_VAULT_TOKEN: 'tok', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' });
  assert.ok(!r.appendSystemPrompt?.includes('tok'), 'the prompt names secrets, never the token');
  // A worker with a browser only: an MCP config with playwright alone.
  const w = resolveLaunch(launchExtras({ browser: { profile: null } }, cmd)!, pw, '', true);
  assert.deepEqual(w, { env: {}, mcpConfig: { mcpServers: { playwright: pw({ profile: null }) } }, allowedTools: ['mcp__playwright'], holdHookS: HOLD_HOOK_TIMEOUT_S });
  // A browser nobody asked for (the one every session has): its server and the hook that waits, and no tool allowed ahead: the session's permission mode asks.
  assert.deepEqual(resolveLaunch({ browser: { profile: null } }, pw), { env: {}, mcpConfig: { mcpServers: { playwright: pw({ profile: null }) } }, holdHookS: HOLD_HOOK_TIMEOUT_S });
  assert.deepEqual(resolveLaunch({ ...sup, browser: { profile: null } }, pw, url).allowedTools, ['mcp__fleet'], 'the supervisor\'s own too: her fleet tools alone are allowed ahead');
  // Secrets only: no MCP config, the paragraph alone.
  const v = resolveLaunch(launchExtras({ vault }, cmd)!, pw, url);
  assert.deepEqual(v, { env: { FLEET_VAULT_URL: url, FLEET_VAULT_TOKEN: 'tok' }, appendSystemPrompt: vaultPrompt(['A', 'B']) });
  assert.deepEqual(resolveLaunch({}, pw), { env: {} });
});

test('ADR-040: a browser nobody asked for that cannot be made ready is left out, with the reason told once, and the rest of the launch stands; one that was asked for refuses the start', () => {
  const busy = () => { throw new Error('EBUSY: resource busy or locked'); };
  const told: string[] = [];
  const sup = launchExtras({ mcp: { hubUrl: 'http://hub', apiToken: 'tok-2' }, appendSystemPrompt: '<identity>' }, cmd)!;
  // As the daemon hands it over: the saved extras with the automatic browser added, and `browserAsked` false.
  const r = resolveLaunch({ ...sup, browser: { profile: null } }, busy, '', false, (why) => told.push(why));
  assert.deepEqual(told, ['EBUSY: resource busy or locked']);
  assert.deepEqual(Object.keys((r.mcpConfig as { mcpServers: object }).mcpServers), ['fleet'], 'Lysica starts with her own tools');
  assert.deepEqual([r.allowedTools, r.holdHookS, r.appendSystemPrompt], [['mcp__fleet'], undefined, '<identity>'], 'and no hook waits for a browser that is not there');
  assert.deepEqual(resolveLaunch({ browser: { profile: null } }, busy), { env: {} }, 'a worker: no MCP config at all');
  for (const b of [{ profile: null }, { profile: 'wa' }, { profile: null, join: 's1' }]) assert.throws(() => resolveLaunch({ browser: b }, busy, '', true, (why) => told.push(why)), /^Error: EBUSY/);
  assert.equal(told.length, 1, 'a refusal is thrown, not told');
});

test('the vault paragraph: the names, how to read one into a variable (?raw) without echoing it, and never to print a value', () => {
  const t = vaultPrompt(['GITHUB_TOKEN']);
  assert.match(t, /GITHUB_TOKEN/);
  // -f: an error answer (401, 403, 404, 503) fails the read instead of handing its body over as the value.
  assert.ok(t.includes('NAME_VALUE=$(printf "Authorization: Bearer %s" "$FLEET_VAULT_TOKEN" | curl -sf -H @- "$FLEET_VAULT_URL/<name>?raw") && <the command>'));
  assert.ok(!/curl -s -H/.test(t), 'never a read that hides a failure');
  assert.match(t, /with "\$NAME_VALUE" where that command needs it/);
  assert.match(t, /If the read fails .* stop: never use the output of a failed read/);
  assert.match(t, /Never echo, print or log a secret's value/);
  assert.ok(!t.includes('{"value"'), 'the raw read: no JSON with the value to print');
});

test('a session\'s first record names its browser and secrets, never the token; one live session holds a profile', () => {
  const p = { accountId: 'a', cwd: '/w', role: 'worker' as const, browser: { profile: 'wa' }, vault: { token: 'secret-tok', names: ['A'] } };
  const info = newSessionInfo(p, { id: 's', nodeId: 'n', accountId: 'a', cwd: '/w', name: 'w-s', at: 't' });
  assert.deepEqual([info.browser, info.secrets, info.name], [{ profile: 'wa' }, ['A'], 'w-s']);
  assert.ok(!JSON.stringify(info).includes('secret-tok'));
  const plain = newSessionInfo({ accountId: 'a', cwd: '/w', role: 'worker' }, { id: 's', nodeId: 'n', accountId: 'a', cwd: '/w', name: 'w-s', at: 't' });
  assert.equal('browser' in plain || 'secrets' in plain || 'worktree' in plain, false);
  const worktree = { path: '/w/.claude/worktrees/x-s', branch: 'fleet/x-s', base: 'a'.repeat(40), repo: '/w' };
  assert.deepEqual(newSessionInfo({ accountId: 'a', cwd: '/w', role: 'worker' }, { id: 's', nodeId: 'n', accountId: 'a', cwd: worktree.path, name: 'w-s', at: 't', worktree }).worktree, worktree, 'N-7: its own worktree');
  const live = [{ info: { ...info, name: 'one' }, running: true }, { info: { ...info, name: 'two', browser: { profile: 'gm' } }, running: false }];
  assert.equal(profileHolder('wa', live)?.name, 'one');
  assert.equal(profileHolder('gm', live), null, 'a stopped session holds nothing');
  assert.equal(profileHolder(null, live), null, 'isolated browsers never collide');
  const ok = { info, accountName: 'main', accountStatus: 'ready', shuttingDown: false, noRoom: null };
  assert.equal(reviveRefusal({ ...ok, profileHeldBy: 'one' }), 'browser profile wa is in use by session one');
});

test('profiles compare as their folders do: case and a trailing dot ignored; a session never holds against itself', () => {
  const info = { id: 'a', name: 'one', browser: { profile: 'gmail' } } as SessionInfo;
  assert.equal(profileHolder('GMail', [{ info, running: true }])?.name, 'one');
  assert.equal(profileHolder('gmail.', [{ info, running: true }])?.name, 'one');
  assert.equal(profileHolder('gmail', [{ info, running: true }], 'a'), null);
});

test('a start asked again is given the task\'s worker that runs in that folder, by the marks the hub takes one by; any other start begins a session', () => {
  const s = { id: 'a', name: 'task-7', role: 'worker', grant: 'observe', state: 'busy', cwd: '/w' } as SessionInfo;
  const asks = { name: 'task-7', role: 'worker' as const };
  assert.equal(workerBegun(asks, '/w', [{ info: { ...s, id: 'b', name: 'task-70' } }, { info: s }])?.id, 'a');
  for (const other of [{ state: 'exited' }, { grant: 'drive' }, { role: 'supervisor' }, { cwd: '/w/x' }]) assert.equal(workerBegun(asks, '/w', [{ info: { ...s, ...other } as SessionInfo }]), null, JSON.stringify(other));
  // Two sessions of the owner's may bear one name.
  assert.equal(workerBegun({ ...asks, name: 'review' }, '/w', [{ info: { ...s, name: 'review' } }]), null);
  assert.equal(workerBegun({ role: 'worker' }, '/w', [{ info: s }]), null);
});

test('the vault URL comes from the hub address the node reaches: ws becomes http, wss https, a path prefix is kept', () => {
  assert.equal(vaultUrlFor('ws://127.0.0.1:7300'), 'http://127.0.0.1:7300/api/vault/session');
  assert.equal(vaultUrlFor('wss://fleet.example.net/'), 'https://fleet.example.net/api/vault/session');
  assert.equal(vaultUrlFor('ws://10.0.0.2:7300/fleet/'), 'http://10.0.0.2:7300/fleet/api/vault/session');
  // The token goes to the hub alone: no userinfo, query or fragment ever reaches the URL it is sent to.
  assert.equal(vaultUrlFor('ws://u:p@h:1/x?q=1#f'), 'http://h:1/x/api/vault/session');
  assert.equal(vaultUrlFor('https://h:2'), 'https://h:2/api/vault/session', 'an http(s) hub URL passes through');
});
