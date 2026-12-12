// The supervisor (RFC §4.5): its charter, starting it on a node with the fleet MCP server and the API token (owner
// only), and the suggestions an observe-only supervisor leaves for the owner to accept or dismiss.
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { mustSession, refs, str } from './common.ts';
import type { Router } from './router.ts';

export const SUPERVISOR_CHARTER = `You are the Fleet supervisor. You oversee Claude Code worker sessions that run on the owner's computers under the owner's own accounts, using the \`fleet\` MCP tools.
- Start with fleet_status to see nodes, accounts (usage) and sessions.
- Read before acting: fleet_last_message and fleet_read_screen show what a session did and what it is waiting for.
- To make a session do something, use fleet_send_prompt, then fleet_wait until it settles. If a session is observe-only, your prompt becomes a suggestion that the owner approves; do not try to work around that.
- Never change grants or permissions, never handle credentials, and keep actions minimal. When an account is depleted, prefer fleet_handoff to another account with headroom.
- Release Fleet itself (fleet_release) only when the owner asks.
- Report what you did and what needs the owner's attention.`;

export function supervisorRoutes(r: Router, hub: Hub): void {
  r.route('POST', '/api/supervisor', async (c) => {
    const nodeId = str(c.body.nodeId, 'nodeId');
    const node = hub.nodes.get(nodeId);
    if (!node) throw new HttpError(404, 'no such node');
    const accountId = c.body.accountId ? String(c.body.accountId) : hub.pickAccount(nodeId)?.id;
    if (!accountId) throw new HttpError(409, 'no ready account on this node for the supervisor');
    const s = await hub.rpc(nodeId, 'session.spawn', {
      accountId, cwd: c.body.cwd ? String(c.body.cwd) : node.roots[0], name: 'supervisor', model: c.body.model ? String(c.body.model) : undefined,
      role: 'supervisor', grant: 'observe', appendSystemPrompt: SUPERVISOR_CHARTER,
      mcp: { hubUrl: hub.cfg.publicUrl, apiToken: c.apiToken },
    });
    hub.audit(c.actor, 'supervisor.start', refs(s), { model: s.model });
    return s;
  }, true);
  r.route('GET', '/api/suggestions', () => ({ suggestions: hub.db.pendingSuggestions() }));
  r.route('POST', '/api/suggestions/:id/accept', async (c) => {
    const sug = hub.db.suggestion(Number(c.params[0]));
    if (!sug || sug.status !== 'pending') throw new HttpError(404, 'no pending suggestion');
    const s = mustSession(hub, sug.sessionId);
    hub.markHuman(s.id);
    const r = await hub.rpc(s.nodeId, 'session.submit', { sessionId: s.id, text: sug.text });
    hub.suggestionChanged(hub.db.resolveSuggestion(sug.id, 'accepted')!);
    hub.audit(c.actor, 'suggestion.accept', refs(s), { text: sug.text.slice(0, 2000), accepted: r.accepted });
    return { ok: true, accepted: r.accepted };
  }, true);
  r.route('POST', '/api/suggestions/:id/dismiss', async (c) => {
    const sug = hub.db.suggestion(Number(c.params[0]));
    if (!sug || sug.status !== 'pending') throw new HttpError(404, 'no pending suggestion');
    hub.suggestionChanged(hub.db.resolveSuggestion(sug.id, 'dismissed')!);
    hub.audit(c.actor, 'suggestion.dismiss', { sessionId: sug.sessionId });
    return { ok: true };
  }, true);
}
