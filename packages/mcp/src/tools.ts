// fleet_* MCP tools for the supervisor (RFC §4.5). Every call goes through the hub API, so hub policy,
// grants, arbitration and audit apply — the supervisor cannot widen its own permissions.
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { SessionInfo, FleetState } from '@fleet/protocol';
import type { FleetClient } from './client.ts';

const text = (v: unknown) => ({ content: [{ type: 'text' as const, text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] });

function brief(s: SessionInfo, st?: FleetState) {
  const acc = st?.accounts.find((a) => a.id === s.accountId);
  const node = st?.nodes.find((n) => n.id === s.nodeId);
  return {
    id: s.id, name: s.name, node: node?.name ?? s.nodeId, account: acc?.name ?? s.accountId, role: s.role, state: s.state, gate: s.gate ?? undefined,
    grant: s.grant, autoRotate: s.autoRotate, cwd: s.cwd, lastPrompt: s.lastPrompt ?? undefined, lastMessage: s.lastMessage?.slice(0, 500) ?? undefined,
    pendingPermission: s.pendingPermission ?? undefined, limitHit: s.limitHit ?? undefined,
  };
}

export function registerFleetTools(server: McpServer, c: FleetClient): void {
  // The SDK's tool() is heavily overloaded; register through one concrete signature.
  const register = server.tool.bind(server) as unknown as (name: string, description: string, shape: z.ZodRawShape, cb: (args: Record<string, unknown>) => Promise<unknown>) => void;
  const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, fn: (a: z.objectOutputType<S, z.ZodTypeAny>) => Promise<unknown>) => {
    register(name, description, shape, async (args) => { try { return text(await fn(args as z.objectOutputType<S, z.ZodTypeAny>)); } catch (e) { return fail(e); } });
  };

  tool('fleet_status', 'Overview of the fleet: nodes (online), accounts (status + usage %) and sessions (state, last message).', {}, async () => {
    const st = await c.fleet();
    return {
      nodes: st.nodes.map((n) => ({ id: n.id, name: n.name, online: n.online, claude: n.claudeVersion, roots: n.roots })),
      accounts: st.accounts.map((a) => ({ id: a.id, name: a.name, node: st.nodes.find((n) => n.id === a.nodeId)?.name, status: a.status, weekPct: a.usage?.weekPct ?? null, sessionPct: a.usage?.sessionPct ?? null, depletedUntil: a.depletedUntil ?? null })),
      sessions: st.sessions.filter((s) => s.role !== 'probe').map((s) => brief(s, st)),
      pendingSuggestions: st.suggestions.length,
    };
  });

  tool('fleet_list_sessions', 'List sessions with their state, grant and last message.', { includeExited: z.boolean().optional() }, async (a) => {
    const st = await c.fleet();
    return st.sessions.filter((s) => s.role !== 'probe' && (a.includeExited || s.state !== 'exited')).map((s) => brief(s, st));
  });

  tool('fleet_spawn', 'Start a new Claude Code worker session on a node. Account is auto-picked (most headroom) unless given.', {
    node: z.string().describe('node id or name'), cwd: z.string().describe('working directory on that node (must be under its roots)'),
    account: z.string().optional(), name: z.string().optional(), model: z.string().optional(), permissionMode: z.string().optional(), prompt: z.string().optional().describe('initial prompt, sent once the session is ready'),
  }, async (a) => {
    const nodeId = await c.resolveNode(a.node);
    const accountId = a.account ? (await c.resolveAccount(a.account)).id : undefined;
    const r = await c.call<SessionInfo>('POST', '/api/sessions', { nodeId, cwd: a.cwd, accountId, name: a.name, model: a.model, permissionMode: a.permissionMode, prompt: a.prompt });
    return brief(r.data, await c.fleet());
  });

  tool('fleet_send_prompt', 'Send a prompt to a session. If the session is observe-only, it becomes a suggestion for the owner to approve.', { session: z.string(), text: z.string() }, async (a) => {
    const s = await c.resolveSession(a.session);
    const r = await c.call<{ accepted?: boolean; suggestion?: { id: number } }>('POST', `/api/sessions/${s.id}/prompt`, { text: a.text });
    return r.status === 202 ? { suggested: true, suggestionId: r.data.suggestion?.id, note: 'observe-only session: queued as a suggestion for the owner' } : { accepted: r.data.accepted };
  });

  tool('fleet_wait', 'Wait for a session to settle (idle / needs permission / limited / exited), or for a specific condition.', {
    session: z.string(), until: z.enum(['idle', 'permission', 'change', 'exited']).optional(), timeoutSec: z.number().optional(),
  }, async (a) => {
    const s = await c.resolveSession(a.session);
    const timeoutMs = (a.timeoutSec ?? 120) * 1000;
    const r = await c.call<{ session: SessionInfo; timedOut: boolean }>('POST', `/api/sessions/${s.id}/wait`, { until: a.until ?? 'idle', timeoutMs }, Math.min(timeoutMs, 10 * 60_000) + 15_000);
    return { timedOut: r.data.timedOut, ...brief(r.data.session, await c.fleet()) };
  });

  tool('fleet_read_screen', "Read the session's current terminal screen as plain text (exactly what the owner sees).", { session: z.string() }, async (a) => {
    const s = await c.resolveSession(a.session);
    return (await c.call<{ text: string }>('GET', `/api/sessions/${s.id}/screen`)).data.text;
  });

  tool('fleet_last_message', "The session's last completed answer (from the Stop hook) and its state.", { session: z.string() }, async (a) => {
    const s = await c.resolveSession(a.session);
    return { state: s.state, lastPrompt: s.lastPrompt ?? null, lastMessage: s.lastMessage ?? null };
  });

  tool('fleet_answer_permission', 'Answer a pending permission dialog: 1 = yes, 2 = yes and accept edits, 3 = no.', { session: z.string(), choice: z.number().int().min(1).max(3) }, async (a) => {
    const s = await c.resolveSession(a.session);
    await c.call('POST', `/api/sessions/${s.id}/answer`, { choice: a.choice });
    return { ok: true };
  });

  tool('fleet_interrupt', 'Interrupt the running turn (Esc).', { session: z.string() }, async (a) => {
    const s = await c.resolveSession(a.session);
    await c.call('POST', `/api/sessions/${s.id}/interrupt`);
    return { ok: true };
  });

  tool('fleet_keys', 'Send raw named keys (enter, esc, tab, shift-tab, up, down, left, right, ctrl-c) or literal text to the terminal.', { session: z.string(), keys: z.array(z.string()) }, async (a) => {
    const s = await c.resolveSession(a.session);
    await c.call('POST', `/api/sessions/${s.id}/keys`, { keys: a.keys });
    return { ok: true };
  });

  tool('fleet_handoff', 'Move a session to another account on the same node (e.g. when its account is depleted). Auto-picks the account with most headroom unless given.', { session: z.string(), account: z.string().optional() }, async (a) => {
    const s = await c.resolveSession(a.session);
    const accountId = a.account ? (await c.resolveAccount(a.account)).id : undefined;
    return brief((await c.call<SessionInfo>('POST', `/api/sessions/${s.id}/handoff`, { accountId })).data, await c.fleet());
  });

  tool('fleet_probe_usage', "Refresh an account's usage via Claude Code's /usage panel (no tokens spent).", { account: z.string() }, async (a) => {
    const acc = await c.resolveAccount(a.account);
    return (await c.call('POST', `/api/accounts/${acc.id}/probe`)).data;
  });

  tool('fleet_kill', 'Stop a session.', { session: z.string() }, async (a) => {
    const s = await c.resolveSession(a.session);
    await c.call('DELETE', `/api/sessions/${s.id}`);
    return { ok: true };
  });
}
