// @fleet/mcp's door: the `fleet` MCP server the supervisor's Claude Code session loads. `registerFleetTools` puts
// the fleet_* tools on an MCP server, `registerObserveTools` what failed by day (O-4), `registerStudioTools` Lysica's gemini_* tools, `registerMemoryTools` her
// memory_* tools, `registerTaskTools` her fleet_task* tools (RFC 002 A-4), `registerWorkstreamTools` her
// fleet_workstream* tools (A-21), `registerEventTools` her fleet_event* tools (ADR-020), `registerCardTools` her fleet_card* tools (H-9, V-8), `registerRuleTools` her fleet_rule* tools (H-10), `registerIdleTools` her fleet_idle* tools (ADR-038), `registerVaultTools` her vault_* tools
// (ADR-010), `registerConnectionTools` her list of the owner's accounts outside Fleet (ADR-031); `FleetClient` is the hub REST client they call, always as the supervisor.
// The process itself is `@fleet/mcp/main` (src/main.ts), which the node launches through --mcp-config.
export { FleetClient } from './client.ts';
export { registerFleetTools } from './tools.ts';
export { realFiles, registerStudioTools, type StudioFiles } from './studio.ts';
export { registerMemoryTools } from './memory.ts';
export { registerObserveTools } from './observe.ts';
export { registerTaskTools } from './tasks.ts';
export { registerWorkstreamTools } from './workstreams.ts';
export { registerVaultTools } from './vault.ts';
export { registerEventTools } from './events.ts';
export { registerCardTools } from './cards.ts';
export { registerConnectionTools } from './connections.ts';
export { registerRuleTools } from './rules.ts';
export { registerIdleTools } from './idle.ts';
