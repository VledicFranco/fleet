// stdio MCP server loaded by the supervisor's Claude Code session (--mcp-config). Env: FLEET_HUB_URL, FLEET_API_TOKEN.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { FleetClient } from './client.ts';
import { registerFleetTools } from './tools.ts';
import { registerStudioTools } from './studio.ts';
import { registerMemoryTools } from './memory.ts';
import { registerObserveTools } from './observe.ts';
import { registerTaskTools } from './tasks.ts';
import { registerWorkstreamTools } from './workstreams.ts';
import { registerVaultTools } from './vault.ts';
import { registerEventTools } from './events.ts';
import { registerCardTools } from './cards.ts';
import { registerConnectionTools } from './connections.ts';
import { registerRuleTools } from './rules.ts';
import { registerIdleTools } from './idle.ts';
import { relayPluginTools } from './plugins.ts';
import { INSTRUCTIONS } from './showing.ts';

const hubUrl = process.env.FLEET_HUB_URL;
const token = process.env.FLEET_API_TOKEN;
if (!hubUrl || !token) { console.error('fleet MCP: FLEET_HUB_URL and FLEET_API_TOKEN are required'); process.exit(2); }

const server = new McpServer({ name: 'fleet', version: '0.1.0' }, { instructions: INSTRUCTIONS });
const client = new FleetClient(hubUrl, token);
registerFleetTools(server, client);
registerStudioTools(server, client);
registerMemoryTools(server, client);
registerObserveTools(server, client);
registerTaskTools(server, client);
registerWorkstreamTools(server, client);
registerVaultTools(server, client);
registerEventTools(server, client);
registerCardTools(server, client);
registerConnectionTools(server, client);
registerRuleTools(server, client);
registerIdleTools(server, client);
const plugins = relayPluginTools(server, client);
// The MCP server lives exactly as long as the Claude Code session that started it: when claude exits (or is
// killed) our stdin closes, and nothing should keep this process around.
const exit = () => process.exit(0);
process.stdin.on('end', exit);
process.stdin.on('close', exit);
for (const sig of ['SIGHUP', 'SIGTERM', 'SIGINT'] as const) process.on(sig, exit);
// Asked before the first list, so she starts with them; a hub that is slow to answer does not hold her start up.
await Promise.race([plugins.refresh(), new Promise((r) => setTimeout(r, 3000))]);
await server.connect(new StdioServerTransport());
