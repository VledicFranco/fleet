// The fleet MCP server a supervisor session runs, as its launch extras say. It is built from the code this daemon runs
// now: a resumed session's saved extras are re-pointed here, because after an update (ADR-006) the release they were
// saved from may be gone. The entry itself is launch.ts's (pure, tested); this file supplies this release's paths.
import type { LaunchExtras } from '../session/index.ts';
import { fleetServer, type McpCommand, type McpEntry } from './launch.ts';

/** The `fleet` MCP server's command line in the code this daemon runs: this node binary, tsx, the MCP main. */
export function mcpCommand(): McpCommand {
  return { node: process.execPath, tsx: import.meta.resolve('tsx'), main: fileFromUrl(import.meta.resolve('@fleet/mcp/main')) };
}

/** The `fleet` server entry of an --mcp-config: this release's MCP main under tsx, talking to `hubUrl`. */
export function fleetMcpServer(hubUrl: string, apiToken: string): McpEntry {
  return fleetServer(mcpCommand(), hubUrl, apiToken);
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
