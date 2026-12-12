// The fleet MCP server a supervisor session runs, as its launch extras say. It is built from the code this daemon runs
// now: a resumed session's saved extras are re-pointed here, because after an update (ADR-006) the release they were
// saved from may be gone.
import type { LaunchExtras } from '../session/index.ts';

interface McpEntry { command: string; args: string[]; env: Record<string, string> }

/** The `fleet` server entry of an --mcp-config: this release's MCP main under tsx, talking to `hubUrl`. */
export function fleetMcpServer(hubUrl: string, apiToken: string): McpEntry {
  const mcpMain = fileFromUrl(import.meta.resolve('@fleet/mcp/main'));
  const tsx = import.meta.resolve('tsx');
  return { command: process.execPath, args: ['--import', tsx, mcpMain], env: { FLEET_HUB_URL: hubUrl, FLEET_API_TOKEN: apiToken } };
}

/** Saved extras with their fleet MCP server rebuilt for the code that runs now (the hub URL and token kept). */
export function currentExtras(extras: LaunchExtras | undefined): LaunchExtras | undefined {
  const servers = (extras?.mcpConfig as { mcpServers?: Record<string, Partial<McpEntry>> } | undefined)?.mcpServers;
  const fleet = servers?.fleet;
  if (!extras || !servers || !fleet?.env?.FLEET_HUB_URL) return extras;
  return { ...extras, mcpConfig: { ...extras.mcpConfig, mcpServers: { ...servers, fleet: fleetMcpServer(fleet.env.FLEET_HUB_URL, fleet.env.FLEET_API_TOKEN ?? '') } } };
}

function fileFromUrl(u: string): string {
  return u.startsWith('file:') ? new URL(u).pathname : u;
}
