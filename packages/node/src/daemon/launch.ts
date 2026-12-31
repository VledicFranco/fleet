// What a session is launched with beyond the account (pure, unit-tested): the `fleet` MCP server and charter a
// supervisor gets (on spawn, and again on revive so a Fleet upgrade, a new API token or a new hub URL reaches Lysica:
// ADR-008), a browser and vault secrets (ADR-010) resolved into its MCP config, prompt and environment at each start,
// the session's first record, whether the computer has room for it, and whether a new session
// may start (before a worktree's git works and again after it, N-7) or an exited one start again.
import { profileKey, type SessionBrowser, type SessionInfo, type SessionWorktree, type SpawnParams } from '@fleet/protocol';
import { HOLD_HOOK_TIMEOUT_S, type BrowserEntry } from '../browser/index.ts';
import type { LaunchExtras, ResolvedLaunch, VaultGrant } from '../session/index.ts';

/** A spawn as the node itself may ask for it: in a folder it made (`cwdTrusted`), with no tools (`sealed`), on no timeline (`quiet`). */
export type OwnSpawn = SpawnParams & { cwdTrusted?: string; sealed?: boolean; quiet?: boolean };

/** How to run the `fleet` MCP server: this node binary, tsx, and the server's entry file. */
export interface McpCommand { node: string; tsx: string; main: string }

/** One `fleet` server entry of an --mcp-config. */
export interface McpEntry { command: string; args: string[]; env: Record<string, string>; alwaysLoad: boolean }

/**
 * The `fleet` MCP server run with `cmd`, talking to `hubUrl` with the supervisor's API token. Its tools load with her
 * conversation (`alwaysLoad`: «Exempt a server from deferral», https://code.claude.com/docs/en/mcp, read 2026-12-20), so
 * she never needs ToolSearch for them, whose answer holds other servers' words (the provenance gate counts it: hub rules/supervisor-gate.ts).
 */
export function fleetServer(cmd: McpCommand, hubUrl: string, apiToken: string): McpEntry {
  return { command: cmd.node, args: ['--import', cmd.tsx, cmd.main], env: { FLEET_HUB_URL: hubUrl, FLEET_API_TOKEN: apiToken }, alwaysLoad: true };
}

/** What a spawn (or a revive or handoff with newer values) saves with the session. */
export function launchExtras(
  p: { mcp?: { hubUrl: string; apiToken: string }; appendSystemPrompt?: string; browser?: SessionBrowser; vault?: VaultGrant; sealed?: boolean; role?: SessionInfo['role'] },
  cmd: McpCommand,
): LaunchExtras | undefined {
  if (p.sealed) return { sealed: true }; // and nothing else, whatever else was asked
  if (p.role === 'probe') return { check: true };
  const x: LaunchExtras = {};
  if (p.mcp) {
    x.mcpConfig = { mcpServers: { fleet: fleetServer(cmd, p.mcp.hubUrl, p.mcp.apiToken) } };
    x.allowedTools = ['mcp__fleet'];
  }
  if (p.appendSystemPrompt) x.appendSystemPrompt = p.appendSystemPrompt;
  if (p.browser) x.browser = { profile: p.browser.profile, ...(p.browser.join ? { join: p.browser.join } : {}) };
  if (p.vault) x.vault = { token: p.vault.token, names: [...p.vault.names] };
  return Object.keys(x).length ? x : undefined;
}

/**
 * The paragraph a session granted vault secrets gets in its system prompt: which ones, and how to read one into a shell
 * variable without it ever reaching the terminal (whatever can read the session's screen or transcript would see it).
 */
export function vaultPrompt(names: string[]): string {
  return [
    `Vault secrets granted to this session by the owner, through Fleet: ${names.join(', ')}.`,
    'Read one only when a task needs it, into a variable, in the same shell command that uses it:',
    '`NAME_VALUE=$(printf "Authorization: Bearer %s" "$FLEET_VAULT_TOKEN" | curl -sf -H @- "$FLEET_VAULT_URL/<name>?raw") && <the command>`',
    'with "$NAME_VALUE" where that command needs it (`&&`: it runs only if the read succeeded).',
    'If the read fails (curl exits non-zero: the secret is not granted, is closed, or the hub cannot be reached), stop: never use the output of a failed read as a value, and tell the owner which secret could not be read.',
    "Never echo, print or log a secret's value (it would show on this session's screen), never repeat it in your replies, and do not write it to files or commit it.",
  ].join(' ');
}

/**
 * The vault's read URL for this node's sessions, from the hub address the node itself connects to (`FLEET_HUB_URL`,
 * ws or wss), so a session on another computer reaches the same hub its node does.
 */
export function vaultUrlFor(hubUrl: string): string {
  const u = new URL(hubUrl);
  u.protocol = u.protocol === 'wss:' ? 'https:' : u.protocol === 'ws:' ? 'http:' : u.protocol;
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}/api/vault/session`;
}

/**
 * One start's launch: the saved extras with the `playwright` server added for a browser (`browserServer` builds it
 * for the code that runs now, so a resume after an update gets this release's paths), the vault paragraph appended to
 * the charter, the vault grant (its token, and `vaultUrl`) as variables for this session alone, and Claude Code's own
 * notes switched off for a supervisor. `browserAsked`: the browser is one the session was started with by request (a
 * profile, an isolated one asked for, another session's): its tools are allowed without a question, as before ADR-040.
 * The one every session gets by itself is not: it is a way out to any site and in to this computer's own ports, so its
 * first use is asked as the session's permission mode says, like any other tool's, and the hook that waits for the
 * owner's hold is there either way. A browser that was asked for and cannot be made ready refuses the start; the one
 * nobody asked for does not: the session starts without it, and `noBrowser` is told why (a worker's work, Lysica and a
 * release's canary do not hang on a folder that would not empty).
 */
export function resolveLaunch(x: LaunchExtras, browserServer: (b: SessionBrowser) => BrowserEntry, vaultUrl = '', browserAsked = false, noBrowser: (why: string) => void = () => {}): ResolvedLaunch {
  const out: ResolvedLaunch = { env: {} };
  // Claude Code keeps no copy of what a reader is given: no transcript, no pasted text, no history.
  if (x.sealed) return { env: { CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1' }, sealed: true };
  // A check comes every quarter of an hour for each account: it leaves no transcript, no «/usage» among the prompts the owner finds again there, and begins no
  // update of Claude Code, which its end, seconds later, would cut each time (https://code.claude.com/docs/en/env-vars, read 2026-12-31).
  if (x.check) return { env: { CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1', DISABLE_AUTOUPDATER: '1' }, check: true };
  const servers = { ...((x.mcpConfig as { mcpServers?: Record<string, unknown> } | undefined)?.mcpServers ?? {}) };
  if (x.browser) {
    try { servers.playwright = browserServer(x.browser); out.holdHookS = HOLD_HOOK_TIMEOUT_S; } catch (e) {
      if (browserAsked) throw e;
      noBrowser(e instanceof Error ? e.message : String(e));
    }
  }
  if (Object.keys(servers).length) out.mcpConfig = { ...x.mcpConfig, mcpServers: servers };
  const tools = [...(x.allowedTools ?? []), ...(servers.playwright && browserAsked ? ['mcp__playwright'] : [])];
  if (tools.length) out.allowedTools = [...new Set(tools)];
  const prompt = [x.appendSystemPrompt, x.vault ? vaultPrompt(x.vault.names) : ''].filter(Boolean).join('\n\n');
  if (prompt) out.appendSystemPrompt = prompt;
  if (x.vault) out.env = { FLEET_VAULT_URL: vaultUrl, FLEET_VAULT_TOKEN: x.vault.token };
  // Lysica's memory is Fleet's alone (A-17): Claude Code would keep notes of its own beside it, in files no rule of
  // Fleet's reaches (https://code.claude.com/docs/en/memory), and load them after a /clear whatever she had read when she
  // wrote them (ADR-022, Consequences: what becomes of the ones she has). A worker keeps them: they belong to its project.
  if (servers.fleet) out.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1';
  return out;
}

/**
 * A new session's first record: its browser, the names of its secrets (never the vault token), the spawn's id (the page's
 * own, else the hub's: it matches a session from a spawn that got no answer to that spawn, ADR-010 §7) and its own
 * worktree (N-7).
 */
export function newSessionInfo(p: SpawnParams, o: { id: string; nodeId: string; accountId: string; cwd: string; name: string; at: string; worktree?: SessionWorktree }): SessionInfo {
  return {
    id: o.id, nodeId: o.nodeId, accountId: o.accountId, name: p.name || o.name, cwd: o.cwd,
    model: p.model ?? null, permissionMode: p.permissionMode ?? null, role: p.role, state: 'spawning', gate: null,
    createdAt: o.at, updatedAt: o.at, cols: p.cols ?? 120, rows: p.rows ?? 36, autoRotate: p.autoRotate ?? false,
    grant: p.grant ?? 'observe', previousAccounts: [], lastMessage: null, lastPrompt: null, limitHit: null, preview: '',
    ...(p.browser ? { browser: { profile: p.browser.profile, ...(p.browser.join ? { join: p.browser.join } : {}) } } : {}),
    ...(p.vault ? { secrets: [...p.vault.names] } : {}),
    ...(p.spawnId ? { spawnId: p.spawnId } : {}),
    ...(o.worktree ? { worktree: o.worktree } : {}),
  };
}

/** The profile a session's own browser keeps: none for one that works in another session's (ADR-040), which reports that one's. */
export const ownProfile = (b: SessionBrowser | null | undefined): string | null => (b && !b.join ? b.profile : null);

/**
 * The live session (other than `exceptId`) that holds a browser profile (one live session per profile per node,
 * ADR-010), if any. A session that joined another's browser holds none.
 */
export function profileHolder(profile: string | null | undefined, sessions: Iterable<{ info: SessionInfo; running: boolean }>, exceptId?: string): SessionInfo | null {
  if (!profile) return null;
  const key = profileKey(profile);
  for (const s of sessions) {
    const held = ownProfile(s.info.browser);
    if (s.running && s.info.id !== exceptId && held && profileKey(held) === key) return s.info;
  }
  return null;
}

/**
 * Why this computer may not start one more session with this role now, or null: a limit the owner wrote that cannot be read, its
 * session cap, then the owner's memory limit (resources/watch.ts). A hidden session (role `probe`: a usage check, a reader) is not counted by the cap, and what
 * it takes is by the limit. For both a session that is between its two claudes (a handoff) has its place: it comes back.
 */
export function roomRefusal(role: SessionInfo['role'], sessions: Iterable<{ place: unknown; info: SessionInfo }>, maxSessions: number, memory: { readonly unreadable: string | null; refusal(role: SessionInfo['role']): string | null }): string | null {
  if (role === 'worker' && memory.unreadable) return memory.unreadable;
  const live = [...sessions].filter((s) => s.place && s.info.role !== 'probe').length;
  return live >= maxSessions ? `node session cap reached (${maxSessions})` : memory.refusal(role);
}

/** Why a start of the supervisor's is not let into a browser the owner has held. */
export const JOIN_TOUCHED = 'the owner has used that session\'s browser themselves, so it may hold a login of theirs: only the owner starts a session in it';

/**
 * Why a new session cannot start now, or null when it can. A login or a probe needs neither a logged-in account nor a free
 * place. Asked before a worktree's git works and again after it, in the same step as the start (N-7): the time git takes
 * lets in nothing the limits refuse by then. `settling`: the worktree being removed that its folder lies in.
 */
export function spawnRefusal(p: Pick<SpawnParams, 'accountId' | 'role' | 'browser' | 'by'>, o: {
  account: { name: string; status: string } | null; shuttingDown: boolean; noRoom: string | null; profileHeldBy?: string | null; settling?: string | null;
  /** Why the browser it asks to work in cannot be joined (ADR-040), in plain words. */
  joinRefused?: string | null;
  /** The owner has held the browser it asks to work in since that session started: it may hold a login of theirs. */
  joinTouched?: boolean;
}): string | null {
  if (o.shuttingDown) return 'node is shutting down';
  if (!o.account) return `no account ${p.accountId}`;
  if (p.role === 'worker' || p.role === 'supervisor') {
    if (o.account.status === 'needs-login') return `account ${o.account.name} needs login`;
    if (o.noRoom) return o.noRoom;
  }
  if (o.joinRefused) return o.joinRefused;
  // Judged by the hub first, from what the node told it; here again by what the node itself knows, at the moment of the start: after a worktree's git, and while the node's link to that browser is lost and the hub is told nothing of it.
  if (p.by === 'supervisor' && o.joinTouched) return JOIN_TOUCHED;
  if (o.profileHeldBy) return `browser profile ${p.browser?.profile} is in use by session ${o.profileHeldBy}`;
  if (o.settling) return `its folder is inside the worktree ${o.settling}, which is being removed`;
  return null;
}

/**
 * The task's worker that runs here already, for a start asked again: the hub heard nothing of the one before while that still
 * looked its folder up (a lost link, no answer in time), and one of the two has begun since (O-12). By the marks the hub takes
 * a task's worker by (tasks/runner.ts, `adopt`); a `task-` name is the hub's alone to give, so no other session has it.
 */
export function workerBegun(p: Pick<SpawnParams, 'name' | 'role'>, cwd: string, sessions: Iterable<{ info: SessionInfo }>): SessionInfo | null {
  if (p.role !== 'worker' || !p.name?.startsWith('task-')) return null;
  for (const { info: s } of sessions) if (s.name === p.name && s.role === 'worker' && s.grant === 'observe' && s.state !== 'exited' && s.cwd === cwd) return s;
  return null;
}

/** Why an exited session cannot be revived now, or null when it can. */
export function reviveRefusal(o: {
  info: SessionInfo; accountName: string; accountStatus: string; shuttingDown: boolean; noRoom: string | null; profileHeldBy?: string | null;
}): string | null {
  if (o.shuttingDown) return 'node is shutting down';
  if (o.info.role !== 'worker' && o.info.role !== 'supervisor') return 'only worker/supervisor sessions can be revived';
  if (o.accountStatus === 'needs-login') return `account ${o.accountName} needs login`;
  if (o.noRoom) return o.noRoom;
  if (o.profileHeldBy) return `browser profile ${o.info.browser?.profile} is in use by session ${o.profileHeldBy}`;
  return null;
}
