// fleet_* MCP tools for the supervisor (RFC §4.5). Every call goes through the hub API, so hub policy,
// grants, arbitration and audit apply — the supervisor cannot widen its own permissions.
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { RELEASE_ANSWER_MS, VAULT_NAME, WORKTREE_SPAWN_MS, type AccountInfo, type NodeResources, type SessionInfo, type FleetState } from '@fleet/protocol';
import type { FleetClient } from './client.ts';
import { registrar } from './register.ts';

/**
 * What a tool that acts answers with: ids and states only, never text a worker controls (its prompt, reply or
 * permission question), so the provenance gate may count the tool as steering nothing (RFC 002 §2).
 */
function handle(s: SessionInfo, st?: FleetState) {
  const { id, name, node, account, role, state, grant, cwd, branch, domain } = brief(s, st);
  return { id, name, node, account, role, state, grant, cwd, branch, domain };
}

function brief(s: SessionInfo, st?: FleetState) {
  const acc = st?.accounts.find((a) => a.id === s.accountId);
  const node = st?.nodes.find((n) => n.id === s.nodeId);
  // Only once the owner has described domains: without any, every worker is in the one built in (ADR-021).
  const domain = s.domain && st?.domains?.length ? { id: s.domain, name: st.domains.find((d) => d.id === s.domain)?.name } : undefined;
  return {
    id: s.id, name: s.name, node: node?.name ?? s.nodeId, account: acc?.name ?? s.accountId, role: s.role, domain, state: s.state, gate: s.gate ?? undefined,
    grant: s.grant, autoRotate: s.autoRotate, cwd: s.cwd, branch: s.worktree?.branch, lastPrompt: s.lastPrompt ?? undefined, lastMessage: s.lastMessage?.slice(0, 500) ?? undefined,
    // Its `brief` is for what is written down: she is told the question once, whole, as she answers it.
    pendingPermission: s.pendingPermission ? { ...s.pendingPermission, brief: undefined } : undefined, limitHit: s.limitHit ?? undefined,
  };
}

/**
 * fleet_release's wait: longer than the hub waits for its keeper, so a release that goes ahead is never reported to
 * Lysica as failed, and under 300 s, where Node's fetch gives up on a response's headers whatever the signal says.
 */
export const RELEASE_CALL_MS = RELEASE_ANSWER_MS + 20_000;

/**
 * fleet_spawn's wait for a worker in its own worktree (N-7): longer than the hub waits for its node's checkout, so a
 * spawn that goes ahead is never reported to Lysica as failed, and under 300 s, as RELEASE_CALL_MS.
 */
export const WORKTREE_SPAWN_CALL_MS = WORKTREE_SPAWN_MS + 20_000;

/**
 * fleet_wait's longest wait in one call: the hub's wait plus WAIT_CALL_SLACK_MS stays under 300 s, where Node's fetch
 * gives up on a response's headers whatever the signal says (a longer wait would be reported "hub unreachable"). A
 * longer wait answers timedOut, and the supervisor calls again.
 */
export const WAIT_MAX_SEC = 270;
/** How much longer than the hub's wait fleet_wait's call waits for the answer. */
export const WAIT_CALL_SLACK_MS = 15_000;

export function registerFleetTools(server: McpServer, c: FleetClient): void {
  const tool = registrar(server);

  tool('fleet_status', 'Overview of the fleet: nodes (online), accounts (status + usage %), the owner\'s domains (their jobs, businesses, home), sessions (state, last message, domain), the prompts that wait for the owner\'s yes (suggestions) and how many outside events wait for you (eventsWaiting: fleet_events). With the memory (MB, paged out included) and CPU (% of one core) each session takes with everything it started, and each node (memMb: its RAM in use); a node with sessionsLimitMb starts no new worker while its sessions take more than that, and refusesWorkers, when there, says why it starts none now.', {}, async () => {
    // The rest stands without the count. A hub from before outside events has no such route (404): left out. Any other
    // failure is said, or events could wait with nobody knowing.
    const uncounted = (e: unknown) => { const why = e instanceof Error ? e.message : String(e); return why.startsWith('404:') ? undefined : `unknown: ${why}`; };
    const [st, eventsWaiting, takes] = await Promise.all([
      c.fleet(),
      c.call<{ waiting: number }>('GET', '/api/events?limit=0').then((r) => r.data.waiting, uncounted),
      // A hub from before it has no such route: the overview comes without what things take.
      c.call<{ nodes?: NodeResources[] }>('GET', '/api/resources', undefined, 10_000).then((r) => r.data.nodes ?? [], () => []),
    ]);
    const nodeTakes = (id: string) => {
      const n = takes.find((t) => t.nodeId === id)?.node;
      return n && { memMb: n.memMb, totalMb: n.totalMb, cpuPct: n.cpuPct, cores: n.cores, sessionsMb: n.sessionsMb, sessionsLimitMb: n.limitMb, refusesWorkers: n.refuses ?? undefined };
    };
    const sessionTakes = (s: SessionInfo) => {
      const u = takes.find((t) => t.nodeId === s.nodeId)?.sessions.find((x) => x.sessionId === s.id);
      return u && { memMb: u.memMb, cpuPct: u.cpuPct };
    };
    return {
      release: st.hub ? { hub: st.hub.release, releasing: st.hub.releasing, branch: st.hub.branch, rollout: st.hub.rollout, changes: st.hub.changes ?? null } : undefined,
      nodes: st.nodes.map((n) => ({ id: n.id, name: n.name, online: n.online, claude: n.claudeVersion, roots: n.roots, release: n.release ?? null, takes: nodeTakes(n.id) })),
      accounts: st.accounts.map((a) => ({ id: a.id, name: a.name, node: st.nodes.find((n) => n.id === a.nodeId)?.name, status: a.status, weekPct: a.usage?.weekPct ?? null, sessionPct: a.usage?.sessionPct ?? null, depletedUntil: a.depletedUntil ?? null })),
      sessions: st.sessions.filter((s) => s.role !== 'probe').map((s) => ({ ...brief(s, st), takes: sessionTakes(s) })),
      domains: st.domains?.length ? st.domains : undefined,
      pendingSuggestions: st.suggestions.map((x) => ({ id: x.id, session: x.sessionId, since: x.createdAt, text: x.text.slice(0, 500) })),
      eventsWaiting,
    };
  });

  tool('fleet_digest', 'Where things stand, from Fleet\'s own records: what waits for the owner, what they last said to you, the outside events waiting for you, open workstreams, tasks, the last decisions and how they want things. A conversation starts with it; ask for it when yours did not, or when much time has passed. Records, not new requests.', {}, async () => (await c.call<{ text: string }>('GET', '/api/lysica/digest')).data.text);

  tool('fleet_list_sessions', 'List sessions with their state, grant, last message and domain (which of the owner\'s lives a worker works for, by its folder; default: none of them).', { includeExited: z.boolean().optional() }, async (a) => {
    const st = await c.fleet();
    return st.sessions.filter((s) => s.role !== 'probe' && (a.includeExited || s.state !== 'exited')).map((s) => brief(s, st));
  });

  tool('fleet_spawn', 'Start a new Claude Code worker session on a node. Account is auto-picked (most headroom) unless given. It may get vault secrets (names from vault_list; it reads them itself), a browser (Playwright: a named profile keeps its logins, such as WhatsApp Web or a Gmail account; null is a fresh one that keeps nothing) and its own git worktree.', {
    node: z.string().describe('node id or name'), cwd: z.string().describe('working directory on that node (must be under its roots)'),
    account: z.string().optional(), name: z.string().optional(), model: z.string().optional(), permissionMode: z.string().optional(), prompt: z.string().optional().describe('initial prompt, sent once the session is ready'),
    secrets: z.array(z.string().regex(VAULT_NAME)).optional().describe('names of vault secrets the worker may read (only those open to agents)'),
    browser: z.object({ profile: z.string().regex(VAULT_NAME).nullable() }).optional().describe('a browser: {profile: "name"} keeps its logins on that node (one session at a time; only a profile the owner opened to agents on the Vault page, else 403), {profile: null} is isolated and always allowed'),
    worktree: z.boolean().optional().describe('true: the worker gets its own git worktree of the repository cwd is in, on a new branch (the answer\'s `branch`) from its last commit, so several workers can change one repository at once. Uncommitted changes in cwd are not in it. Fleet merges nothing: the work reaches another branch only when someone merges it. Removing the session removes the worktree only when nothing in it is uncommitted and its work is in the main checkout\'s branch; otherwise it stays, and Fleet says where. Default false: the worker runs in cwd itself'),
  }, async (a) => {
    const nodeId = await c.resolveNode(a.node);
    // A hub or a node that predates worktrees would drop the field and start the worker in the shared folder; a node whose
    // git cannot make one says why.
    const on = a.worktree ? (await c.fleet()).nodes.find((n) => n.id === nodeId) : undefined;
    if (a.worktree && !on?.worktrees) throw new Error(on?.worktreesRefusal ? `that computer cannot make a worktree (${on.worktreesRefusal}): nothing was started` : 'the Fleet on that computer (or the hub) predates worktrees: nothing was started');
    const accountId = a.account ? (await c.resolveAccount(a.account)).id : undefined;
    const r = await c.call<SessionInfo>('POST', '/api/sessions', { nodeId, cwd: a.cwd, accountId, name: a.name, model: a.model, permissionMode: a.permissionMode, prompt: a.prompt, secrets: a.secrets, browser: a.browser, ...(a.worktree ? { worktree: true } : {}) }, a.worktree ? WORKTREE_SPAWN_CALL_MS : undefined);
    return handle(r.data, await c.fleet());
  });

  tool('fleet_send_prompt', 'Send a prompt to a session. If the session is observe-only, it becomes a suggestion for the owner to approve. Refused (409), with nothing typed, while the session asks for a permission or a folder\'s trust; while another prompt of Fleet\'s is already under way into it (send it again once that one is in; where the error says it may stand in its prompt box, only the owner at its terminal can send or clear it first); and when typing into its terminal is under way (send it again once that is sent or cleared). Sent again, it is judged again: to a session you no longer drive, it becomes a suggestion. `queued`: it was typed while the session works, which reads it when it is done: never send it again.', { session: z.string(), text: z.string() }, async (a) => {
    const s = await c.resolveSession(a.session);
    const r = await c.call<{ accepted?: boolean; queued?: true; suggestion?: { id: number } }>('POST', `/api/sessions/${s.id}/prompt`, { text: a.text });
    return r.status === 202 ? { suggested: true, suggestionId: r.data.suggestion?.id, note: 'observe-only session: queued as a suggestion for the owner' } : { accepted: r.data.accepted, ...(r.data.queued ? { queued: true, note: 'the session is working and reads it when it is done: do not send it again' } : {}) };
  });

  tool('fleet_wait', `Wait for a session to settle (idle / needs permission / limited / exited), or for a specific condition. At most ${WAIT_MAX_SEC} s per call (default 120): timedOut true means call again to wait longer.`, {
    session: z.string(), until: z.enum(['idle', 'permission', 'change', 'exited']).optional(), timeoutSec: z.number().optional(),
  }, async (a) => {
    const s = await c.resolveSession(a.session);
    const sec = Math.min(Math.max(Number.isFinite(a.timeoutSec) ? a.timeoutSec! : 120, 0), WAIT_MAX_SEC);
    const timeoutMs = Math.round(sec * 1000);
    const r = await c.call<{ session: SessionInfo; timedOut: boolean }>('POST', `/api/sessions/${s.id}/wait`, { until: a.until ?? 'idle', timeoutMs }, timeoutMs + WAIT_CALL_SLACK_MS);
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

  tool('fleet_answer_permission', 'Answer a pending permission dialog: 1 = yes to this one call, 2 = the yes that also allows what comes after (no more questions for such a command, accepted edits, auto mode for a plan; 409 when the dialog has none), 3 = no. `at` is the pendingPermission\'s as you read it: the answer is refused (409) if the session asks something else by now, so read what it asks and decide again.', { session: z.string(), choice: z.number().int().min(1).max(3), at: z.string().optional().describe('pendingPermission.at of the question you are answering') }, async (a) => {
    const s = await c.resolveSession(a.session);
    const now = s.pendingPermission;
    if (a.at !== undefined && a.at !== now?.at) throw new Error(now ? 'It asks something else by now: read the session again, then decide' : 'It asks for nothing now');
    await c.call('POST', `/api/sessions/${s.id}/answer`, { choice: a.choice, ...(now ? { asked: now } : {}) });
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
    return handle((await c.call<SessionInfo>('POST', `/api/sessions/${s.id}/handoff`, { accountId })).data, await c.fleet());
  });

  tool('fleet_probe_usage', "Refresh an account's usage via Claude Code's /usage panel (no tokens spent).", { account: z.string() }, async (a) => {
    const acc = await c.resolveAccount(a.account);
    const { id, name, status, usage, depletedUntil } = (await c.call<AccountInfo>('POST', `/api/accounts/${acc.id}/probe`)).data;
    return { id, name, status, usage, depletedUntil }; // never depletedReason: it is a line from a worker's screen
  });

  tool('fleet_release', "Release a commit of the Fleet repository (ADR-006): by default the release branch (origin/main). You may release only when the owner has switched it on (403 otherwise), and only the branch's current tip. The hub's keeper builds it and starts the new hub beside the running one, switches over only once the new hub is healthy, and goes back if it is not. Then each computer restarts into it once its sessions are between turns; yours too, and you resume with this conversation. Returns at once: follow it in fleet_status (release) and the events.", {
    ref: z.string().optional().describe('branch, tag or commit; default: the release branch'),
  }, async (a) => {
    const ref = a.ref ?? (await c.fleet()).hub?.branch ?? 'origin/main';
    const r = await c.call<{ release: string; current: boolean }>('POST', '/api/release', { ref }, RELEASE_CALL_MS);
    return r.data.current
      ? { release: r.data.release, note: 'the hub already runs it; the computers still on another release are being updated' }
      : { release: r.data.release, note: 'release started: building, then the new hub is canaried; the computers follow once it is committed' };
  });

  tool('fleet_kill', 'Stop a session.', { session: z.string() }, async (a) => {
    const s = await c.resolveSession(a.session);
    await c.call('DELETE', `/api/sessions/${s.id}`);
    return { ok: true };
  });
}
