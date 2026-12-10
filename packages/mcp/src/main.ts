// stdio MCP server loaded by the supervisor's Claude Code session (--mcp-config). Env: FLEET_HUB_URL, FLEET_API_TOKEN.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { FleetClient } from './client.ts';
import { registerFleetTools } from './tools.ts';

const hubUrl = process.env.FLEET_HUB_URL;
const token = process.env.FLEET_API_TOKEN;
if (!hubUrl || !token) { console.error('fleet MCP: FLEET_HUB_URL and FLEET_API_TOKEN are required'); process.exit(2); }

const server = new McpServer({ name: 'fleet', version: '0.1.0' });
registerFleetTools(server, new FleetClient(hubUrl, token));
await server.connect(new StdioServerTransport());
