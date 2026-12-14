// A supervisor's launch extras (the fleet MCP server with the hub URL and API token, the charter, only mcp__fleet
// allowed without asking), a plain charter alone, nothing at all; and the revive guards in their order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { launchExtras, reviveRefusal } from './launch.ts';

const cmd = { node: '/bin/node', tsx: 'file:///tsx', main: '/mcp/main.ts' };

test('launch extras: the fleet MCP server for a supervisor, a charter alone, or nothing', () => {
  const sup = launchExtras({ mcp: { hubUrl: 'http://hub', apiToken: 'tok-2' }, appendSystemPrompt: '<identity>' }, cmd);
  assert.deepEqual(sup, {
    mcpConfig: { mcpServers: { fleet: { command: '/bin/node', args: ['--import', 'file:///tsx', '/mcp/main.ts'], env: { FLEET_HUB_URL: 'http://hub', FLEET_API_TOKEN: 'tok-2' } } } },
    appendSystemPrompt: '<identity>', allowedTools: ['mcp__fleet'],
  });
  assert.deepEqual(launchExtras({ appendSystemPrompt: 'be brief' }, cmd), { appendSystemPrompt: 'be brief' });
  assert.equal(launchExtras({}, cmd), undefined);
});

test('revive guards: shutting down, role, login, the session cap; otherwise allowed', () => {
  const info = { role: 'supervisor' } as SessionInfo;
  const ok = { info, accountName: 'main', accountStatus: 'ready', shuttingDown: false, running: 1, maxSessions: 8 };
  assert.equal(reviveRefusal(ok), null);
  assert.equal(reviveRefusal({ ...ok, shuttingDown: true }), 'node is shutting down');
  assert.match(reviveRefusal({ ...ok, info: { role: 'login' } as SessionInfo }) ?? '', /only worker\/supervisor/);
  assert.equal(reviveRefusal({ ...ok, accountStatus: 'needs-login' }), 'account main needs login');
  assert.equal(reviveRefusal({ ...ok, running: 8 }), 'node session cap reached (8)');
});
