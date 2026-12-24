// The plugins' tools (ADR-017 §8): the hub's, relayed. This server runs from her computer's release and the plugins live
// in the hub, so the list, each tool's schema and its deadline come from the hub, and a call goes back to it as it is:
// a new plugin needs nothing here. A hub from before plugins answers 404: none. The list is asked again every half
// minute, and Claude Code is told when it changed.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { PluginTool, PluginToolAnswer } from '@fleet/protocol';
import type { FleetClient } from './client.ts';
import { fail, offers, text } from './register.ts';

const ASK_EVERY_MS = 30_000;
/** Past the tool's own deadline on the hub, so the hub's words arrive instead of a timeout here. */
const CALL_SLACK_MS = 10_000;
const DEFAULT_DEADLINE_MS = 240_000;

type Handler = (request: unknown, extra: unknown) => Promise<unknown>;
export type HubCalls = Pick<FleetClient, 'call'>;

export interface PluginRelay { refresh(): Promise<void>; stop(): void }

/** Adds the hub's plugin tools to those registered on `server`. Call it after those are registered, before connecting. */
export function relayPluginTools(server: McpServer, client: HubCalls, o: { log?: (line: string) => void } = {}): PluginRelay {
  const log = o.log ?? ((l) => console.error(`fleet MCP: ${l}`));
  // The SDK's own two handlers, kept for this server's tools: McpServer takes zod shapes only, and these are JSON Schemas.
  const own = (server.server as unknown as { _requestHandlers?: Map<string, Handler> })._requestHandlers;
  const list = own?.get('tools/list'), call = own?.get('tools/call');
  let tools: PluginTool[] = [];
  let known = '';
  if (!list || !call) {
    log('this version of the MCP SDK keeps its handlers elsewhere: the plugins\' tools are left out');
    return { refresh: async () => undefined, stop: () => undefined };
  }
  /** Fleet's own tools, and the plugins' that do not take the name of one. */
  const both = async (extra: unknown) => {
    const mine = (await list({ method: 'tools/list', params: {} }, extra)) as { tools: Array<{ name: string }> };
    const names = new Set(mine.tools.map((t) => t.name));
    return { mine, theirs: tools.filter((t) => !names.has(t.name)) };
  };
  server.server.setRequestHandler(ListToolsRequestSchema, async (_req, extra) => {
    const { mine, theirs } = await both(extra);
    return { ...mine, tools: [...mine.tools, ...theirs.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))] } as never;
  });
  server.server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
    const tool = (await both(extra)).theirs.find((t) => t.name === req.params.name);
    if (!tool) return (await call(req, extra)) as never;
    try {
      const r = await client.call<PluginToolAnswer>('POST', `/api/plugins/tools/${encodeURIComponent(tool.name)}`, { input: req.params.arguments ?? {} }, (tool.timeoutMs ?? DEFAULT_DEADLINE_MS) + CALL_SLACK_MS);
      return text(r.data.result) as never;
    } catch (e) { return fail(e) as never; }
  });
  const refresh = async (): Promise<void> => {
    let next: PluginTool[];
    try {
      const { data } = await client.call<{ tools?: PluginTool[] }>('GET', '/api/plugins/tools', undefined, 10_000);
      next = (Array.isArray(data.tools) ? data.tools : []).filter((t) => typeof t?.name === 'string' && typeof t.description === 'string' && t.inputSchema && typeof t.inputSchema === 'object');
    } catch (e) {
      if (!(e instanceof Error && /^404\b/.test(e.message))) return; // away for now: the tools she has stay
      next = [];
    }
    const now = JSON.stringify(next);
    if (now === known) return;
    known = now;
    tools = next;
    for (const t of next) offers(server).add(t.name);
    if (server.isConnected()) server.sendToolListChanged();
  };
  const timer = setInterval(() => void refresh(), ASK_EVERY_MS);
  timer.unref();
  return { refresh, stop: () => clearInterval(timer) };
}
