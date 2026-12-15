// Wire messages. Node<->hub over /ws/node, browser<->hub over /ws. JSON text frames; terminal output
// travels in binary frames (see frames.ts).
import { z } from 'zod';
import { AccountInfo, NodeInfo, SessionInfo, FleetEvent, Suggestion, SessionRole, type WorkdirItem } from './model.ts';

// ---------------------------------------------------------------- node -> hub
export const NodeHello = z.object({
  t: z.literal('hello'),
  protocol: z.number(),
  nodeId: z.string(),
  name: z.string(),
  hostname: z.string(),
  os: z.string(),
  version: z.string(),
  claudeVersion: z.string().nullable(),
  roots: z.array(z.string()),
  /** ADR-006: the release this daemon runs (null: a source checkout) and whether fleet-keeper runs it. Older nodes omit both. */
  release: z.string().nullable().optional(),
  keeper: z.boolean().optional(),
});
export const NodeToHub = z.discriminatedUnion('t', [
  NodeHello,
  z.object({ t: z.literal('inventory'), accounts: z.array(AccountInfo), sessions: z.array(SessionInfo) }),
  z.object({ t: z.literal('account'), account: AccountInfo }),
  z.object({ t: z.literal('account.removed'), accountId: z.string() }),
  z.object({ t: z.literal('session'), session: SessionInfo }),
  z.object({ t: z.literal('session.removed'), sessionId: z.string() }),
  z.object({ t: z.literal('event'), event: FleetEvent.omit({ id: true }) }),
  z.object({ t: z.literal('rpc.result'), id: z.number(), ok: z.boolean(), result: z.unknown().optional(), error: z.string().optional() }),
]);
export type NodeToHub = z.infer<typeof NodeToHub>;

// ---------------------------------------------------------------- hub -> node
export const SpawnParams = z.object({
  accountId: z.string(),
  cwd: z.string(),
  name: z.string().optional(),
  model: z.string().optional(),
  permissionMode: z.string().optional(),
  role: SessionRole.default('worker'),
  prompt: z.string().optional(),
  autoRotate: z.boolean().optional(),
  grant: z.enum(['observe', 'drive']).optional(),
  appendSystemPrompt: z.string().optional(),
  /** When set, the session gets the `fleet` MCP server (supervisor sessions). */
  mcp: z.object({ hubUrl: z.string(), apiToken: z.string() }).optional(),
  cols: z.number().optional(),
  rows: z.number().optional(),
});
export type SpawnParams = z.infer<typeof SpawnParams>;

export const RpcMethods = {
  'session.spawn': SpawnParams,
  'session.kill': z.object({ sessionId: z.string() }),
  'session.forget': z.object({ sessionId: z.string() }),
  'session.trust': z.object({ sessionId: z.string() }),
  'session.input': z.object({ sessionId: z.string(), data: z.string() }),
  'session.submit': z.object({ sessionId: z.string(), text: z.string() }),
  'session.interrupt': z.object({ sessionId: z.string() }),
  'session.answer': z.object({ sessionId: z.string(), choice: z.number().int().min(1).max(9) }),
  'session.resize': z.object({ sessionId: z.string(), cols: z.number().int().min(20).max(500), rows: z.number().int().min(5).max(200) }),
  'session.snapshot': z.object({ sessionId: z.string() }),
  'session.screen': z.object({ sessionId: z.string(), scrollback: z.boolean().optional() }),
  'session.handoff': z.object({ sessionId: z.string(), toAccountId: z.string() }),
  'session.update': z.object({ sessionId: z.string(), autoRotate: z.boolean().optional(), grant: z.enum(['observe', 'drive']).optional() }),
  'account.create': z.object({ name: z.string().min(1).max(64), adoptConfigDir: z.string().optional() }),
  'account.login': z.object({ accountId: z.string() }),
  'account.refresh': z.object({ accountId: z.string() }),
  'account.probe': z.object({ accountId: z.string() }),
  'account.remove': z.object({ accountId: z.string() }),
  'workdirs.list': z.object({ query: z.string().optional() }),
  /**
   * ADR-006: restart into `release` once no session is mid-turn or typed in for `humanActiveMs` (waiting at most
   * `drainMs`) and the keeper says yes; the keeper then canaries it and rolls it back on failure.
   */
  'node.update': z.object({ release: z.string().regex(/^[0-9a-f]{40}$/), drainMs: z.number().int().positive().optional(), humanActiveMs: z.number().int().nonnegative().optional() }),
} as const;
export type RpcMethod = keyof typeof RpcMethods;
export type RpcParams<M extends RpcMethod> = z.infer<(typeof RpcMethods)[M]>;

export interface RpcResults {
  'session.spawn': SessionInfo;
  'session.kill': { ok: true };
  'session.forget': { ok: true };
  'session.trust': { ok: true };
  'session.input': { ok: true };
  'session.submit': { accepted: boolean };
  'session.interrupt': { ok: true };
  'session.answer': { ok: true };
  'session.resize': { ok: true };
  'session.snapshot': TermSnapshot;
  'session.screen': { text: string };
  'session.handoff': SessionInfo;
  'session.update': SessionInfo;
  'account.create': AccountInfo;
  'account.login': SessionInfo;
  'account.refresh': AccountInfo;
  'account.probe': AccountInfo;
  'account.remove': { ok: true };
  'workdirs.list': { dirs: string[]; items: WorkdirItem[] };
  /** started: the update is under way (its progress comes as node.update.* events); false: why not (already on it). */
  'node.update': { started: boolean; reason?: string };
}

export interface TermSnapshot { sessionId: string; seq: number; cols: number; rows: number; data: string }

export const HubToNode = z.discriminatedUnion('t', [
  // `release`: what the hub runs (ADR-006), null from a checkout; a node drops an update to any other (older hubs omit it).
  z.object({ t: z.literal('welcome'), hubVersion: z.string(), release: z.string().nullable().optional() }),
  z.object({ t: z.literal('rpc'), id: z.number(), method: z.string(), params: z.unknown() }),
  z.object({ t: z.literal('term.sub'), sessionId: z.string() }),
  z.object({ t: z.literal('term.unsub'), sessionId: z.string() }),
]);
export type HubToNode = z.infer<typeof HubToNode>;

// ---------------------------------------------------------------- browser <-> hub
export const BrowserToHub = z.discriminatedUnion('t', [
  z.object({ t: z.literal('attach'), sessionId: z.string() }),
  z.object({ t: z.literal('detach'), sessionId: z.string() }),
  z.object({ t: z.literal('input'), sessionId: z.string(), data: z.string() }),
  z.object({ t: z.literal('resize'), sessionId: z.string(), cols: z.number().int(), rows: z.number().int() }),
]);
export type BrowserToHub = z.infer<typeof BrowserToHub>;

/** One node's part in a rollout (ADR-006). */
export interface RolloutNode { nodeId: string; name: string; state: 'pending' | 'updating' | 'done' | 'failed' | 'skipped'; detail?: string }

/** Moving every node to the hub's release, one at a time, the node with the least to lose first. */
export interface Rollout { release: string; state: 'running' | 'done' | 'failed'; startedAt: string; nodes: RolloutNode[] }

/**
 * What the hub runs (ADR-006): its release (null: a source checkout), whether fleet-keeper runs it, whether a release is
 * under way, the release branch (what a release defaults to, and all the supervisor may release), whether the owner lets
 * the supervisor release at all (off by default), and the last rollout.
 */
export interface HubInfo {
  release: string | null; keeper: boolean; releasing: boolean; branch: string; supervisor: boolean; rollout: Rollout | null;
  /** The id of the web UI build the hub serves (`dist/build.json`); a page whose own id differs offers to reload (never when either is unknown). */
  web?: string | null;
}

export interface FleetState {
  nodes: NodeInfo[];
  accounts: AccountInfo[];
  sessions: SessionInfo[];
  events: FleetEvent[];
  suggestions: Suggestion[];
  /** Absent from hubs that predate releases. */
  hub?: HubInfo;
}

export type HubToBrowser =
  | ({ t: 'fleet' } & FleetState)
  | { t: 'node'; node: NodeInfo }
  | { t: 'account'; account: AccountInfo }
  | { t: 'account.removed'; accountId: string }
  | { t: 'session'; session: SessionInfo }
  | { t: 'session.removed'; sessionId: string }
  | { t: 'event'; event: FleetEvent }
  | { t: 'suggestion'; suggestion: Suggestion }
  | { t: 'hub'; hub: HubInfo }
  | ({ t: 'term.snapshot' } & TermSnapshot)
  | { t: 'term.error'; sessionId: string; message: string }
  | { t: 'error'; message: string };
