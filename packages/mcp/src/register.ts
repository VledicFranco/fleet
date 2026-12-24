// How a tool goes on the MCP server: one concrete signature over the SDK's overloaded tool(), every result as JSON
// text, and every failure as a tool error with its message (never a throw, so the supervisor reads the hub's words).
import type { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

export const text = (v: unknown) => ({ content: [{ type: 'text' as const, text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
export const fail = (e: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] });

export type Tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, fn: (a: z.objectOutputType<S, z.ZodTypeAny>) => Promise<unknown>) => void;

const offered = new WeakMap<McpServer, Set<string>>();
/** The names of the tools `server` has or had: its own, and the plugins' (plugins.ts). A tool of this server's that is not here is none (observe.ts). */
export function offers(server: McpServer): Set<string> {
  const names = offered.get(server) ?? new Set<string>();
  offered.set(server, names);
  return names;
}

export function registrar(server: McpServer): Tool {
  const register = server.tool.bind(server) as unknown as (name: string, description: string, shape: z.ZodRawShape, cb: (args: Record<string, unknown>) => Promise<unknown>) => void;
  return (name, description, shape, fn) => {
    offers(server).add(name);
    register(name, description, shape, async (args) => { try { return text(await fn(args as never)); } catch (e) { return fail(e); } });
  };
}
