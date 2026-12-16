// What a session is launched with beyond the account (pure, unit-tested): the `fleet` MCP server and charter a
// supervisor gets (on spawn, and again on revive so a Fleet upgrade, a new API token or a new hub URL reaches Lysica:
// ADR-008), and whether an exited session may be started again.
import type { SessionInfo } from '@fleet/protocol';
import type { LaunchExtras } from '../session/index.ts';

/** How to run the `fleet` MCP server: this node binary, tsx, and the server's entry file. */
export interface McpCommand { node: string; tsx: string; main: string }

/** One `fleet` server entry of an --mcp-config. */
export interface McpEntry { command: string; args: string[]; env: Record<string, string> }

/** The `fleet` MCP server run with `cmd`, talking to `hubUrl` with the supervisor's API token. */
export function fleetServer(cmd: McpCommand, hubUrl: string, apiToken: string): McpEntry {
  return { command: cmd.node, args: ['--import', cmd.tsx, cmd.main], env: { FLEET_HUB_URL: hubUrl, FLEET_API_TOKEN: apiToken } };
}

export function launchExtras(p: { mcp?: { hubUrl: string; apiToken: string }; appendSystemPrompt?: string }, cmd: McpCommand): LaunchExtras | undefined {
  if (p.mcp) {
    return {
      mcpConfig: { mcpServers: { fleet: fleetServer(cmd, p.mcp.hubUrl, p.mcp.apiToken) } },
      appendSystemPrompt: p.appendSystemPrompt,
      allowedTools: ['mcp__fleet'],
    };
  }
  return p.appendSystemPrompt ? { appendSystemPrompt: p.appendSystemPrompt } : undefined;
}

/** Why an exited session cannot be revived now, or null when it can. */
export function reviveRefusal(o: { info: SessionInfo; accountName: string; accountStatus: string; shuttingDown: boolean; running: number; maxSessions: number }): string | null {
  if (o.shuttingDown) return 'node is shutting down';
  if (o.info.role !== 'worker' && o.info.role !== 'supervisor') return 'only worker/supervisor sessions can be revived';
  if (o.accountStatus === 'needs-login') return `account ${o.accountName} needs login`;
  if (o.running >= o.maxSessions) return `node session cap reached (${o.maxSessions})`;
  return null;
}
