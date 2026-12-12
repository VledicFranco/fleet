// Domain model shared by node, hub, web and mcp. Plain data only (JSON-serializable).
import { z } from 'zod';

export const PROTOCOL_VERSION = 1;

export const SessionState = z.enum(['spawning', 'gate', 'idle', 'busy', 'awaiting-permission', 'limited', 'exited']);
export type SessionState = z.infer<typeof SessionState>;

/** Interactive screens that appear before Claude Code's hooks run (detected from screen text). */
export const GateKind = z.enum(['trust', 'onboarding', 'login', 'other']);
export type GateKind = z.infer<typeof GateKind>;

export const AccountStatus = z.enum(['unknown', 'needs-login', 'ready', 'depleted']);
export type AccountStatus = z.infer<typeof AccountStatus>;

export const UsageSource = z.enum(['statusline', 'probe', 'limit']);

export const Usage = z.object({
  /** 0..100, "Current week (all models)" / statusline rate_limits.seven_day. */
  weekPct: z.number().nullable().optional(),
  weekResetsAt: z.string().nullable().optional(),
  weekResetsText: z.string().nullable().optional(),
  /** 0..100, "Current session" / statusline rate_limits.five_hour. */
  sessionPct: z.number().nullable().optional(),
  sessionResetsAt: z.string().nullable().optional(),
  sessionResetsText: z.string().nullable().optional(),
  observedAt: z.string(),
  source: UsageSource,
});
export type Usage = z.infer<typeof Usage>;

export const AccountInfo = z.object({
  /** Globally unique (node-generated, random). */
  id: z.string(),
  nodeId: z.string(),
  name: z.string(),
  configDir: z.string(),
  status: AccountStatus,
  /** From `claude auth status` (never from credentials). */
  email: z.string().nullable().optional(),
  plan: z.string().nullable().optional(),
  loginExpiresAt: z.string().nullable().optional(),
  usage: Usage.nullable().optional(),
  depletedUntil: z.string().nullable().optional(),
  depletedReason: z.string().nullable().optional(),
  /** Existing config dir adopted by Fleet (e.g. ~/.claude): never deleted on account removal. */
  adopted: z.boolean().optional(),
});
export type AccountInfo = z.infer<typeof AccountInfo>;

export const SessionRole = z.enum(['worker', 'supervisor', 'login', 'probe']);
export type SessionRole = z.infer<typeof SessionRole>;

/** What the supervisor may do to a session (D-3): observe = read + suggest, drive = act. */
export const SupervisorGrant = z.enum(['observe', 'drive']);
export type SupervisorGrant = z.infer<typeof SupervisorGrant>;

export const SessionInfo = z.object({
  /** Fleet session id == Claude Code session id (UUID, assigned by the node via --session-id). */
  id: z.string(),
  nodeId: z.string(),
  accountId: z.string(),
  name: z.string(),
  cwd: z.string(),
  model: z.string().nullable().optional(),
  permissionMode: z.string().nullable().optional(),
  role: SessionRole,
  state: SessionState,
  gate: GateKind.nullable().optional(),
  pid: z.number().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastPrompt: z.string().nullable().optional(),
  /** Stop hook's last_assistant_message: the turn result. */
  lastMessage: z.string().nullable().optional(),
  /** Last non-empty lines of the screen (grid thumbnail). */
  preview: z.string().optional(),
  cols: z.number(),
  rows: z.number(),
  exitCode: z.number().nullable().optional(),
  limitHit: z.object({ at: z.string(), message: z.string() }).nullable().optional(),
  autoRotate: z.boolean(),
  grant: SupervisorGrant,
  /** Accounts this session ran on before (handoff history, oldest first). */
  previousAccounts: z.array(z.string()).optional(),
  transcriptPath: z.string().nullable().optional(),
  pendingPermission: z.object({ tool: z.string(), summary: z.string() }).nullable().optional(),
});
export type SessionInfo = z.infer<typeof SessionInfo>;

export const NodeInfo = z.object({
  id: z.string(),
  name: z.string(),
  hostname: z.string(),
  os: z.string(),
  version: z.string(),
  claudeVersion: z.string().nullable().optional(),
  roots: z.array(z.string()),
  online: z.boolean(),
  connectedAt: z.string().nullable().optional(),
  lastSeen: z.string(),
  /** The release (commit sha) this node runs, or null when it runs from a source checkout (ADR-006). */
  release: z.string().nullable().optional(),
  /** Run by fleet-keeper, so the hub may ask it to update itself (`node.update`). */
  keeper: z.boolean().optional(),
});
export type NodeInfo = z.infer<typeof NodeInfo>;

export const Actor = z.enum(['human', 'supervisor', 'system']);
export type Actor = z.infer<typeof Actor>;

export const FleetEvent = z.object({
  id: z.number(),
  at: z.string(),
  nodeId: z.string().nullable().optional(),
  sessionId: z.string().nullable().optional(),
  accountId: z.string().nullable().optional(),
  /** e.g. hook.UserPromptSubmit, hook.Stop, session.state, account.depleted, session.handoff, audit.prompt */
  kind: z.string(),
  actor: Actor.nullable().optional(),
  data: z.record(z.unknown()),
});
export type FleetEvent = z.infer<typeof FleetEvent>;
export type NewFleetEvent = Omit<FleetEvent, 'id'>;

export const Suggestion = z.object({
  id: z.number(),
  sessionId: z.string(),
  text: z.string(),
  status: z.enum(['pending', 'accepted', 'dismissed']),
  createdAt: z.string(),
  resolvedAt: z.string().nullable().optional(),
});
export type Suggestion = z.infer<typeof Suggestion>;

export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions'] as const;

/** One entry of the workdir picker (a directory under a node's roots). */
export interface WorkdirItem {
  path: string;
  name: string;
  /** Has a `.git` entry. */
  git: boolean;
  /** Is one of the node's configured roots. */
  root: boolean;
  /** Parent folder relative to its root ('' for a root or a direct child). */
  parent: string;
  /** Last activity (ms since epoch): `.git` mtime for repos, directory mtime otherwise. */
  mtime: number;
}
