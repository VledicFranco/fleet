// Domain model shared by node, hub, web and mcp. Plain data only (JSON-serializable).
import { z } from 'zod';
import { VAULT_NAME } from './names.ts';

/** What a node's `hello` says it speaks. Another number than the hub's is logged there and closes nothing (README, Documentation). */
export const PROTOCOL_VERSION = 1;

export const SessionState = z.enum(['spawning', 'gate', 'idle', 'busy', 'awaiting-permission', 'limited', 'exited']);
export type SessionState = z.infer<typeof SessionState>;

/**
 * A screen that waits for somebody and that no hook tells of, read off the screen: those of a start, before Claude Code's hooks run (`trust`, `onboarding`, `login`), and what has
 * stood in the place of the prompt box for a few seconds since: whether to trust another folder (`trust` with `otherFolder`), or any other menu (`other`), both answered in its terminal alone.
 */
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

/** A vault secret's or a browser profile's name (ADR-010, names.ts). */
export const VaultName = z.string().regex(VAULT_NAME, 'a name starts with a letter and has only letters, digits, _ . -, at most 64');

/** A vault entry as listed: never its value (ADR-010). */
export const VaultEntry = z.object({
  name: VaultName,
  note: z.string(),
  /** Agents may use it: the supervisor reads it, and it may be granted to a session. */
  agents: z.boolean(),
  updatedAt: z.string(),
  /**
   * Its record does not open with the flag the file shows (the flag, the value or the nonce was changed in the file):
   * `agents` is then the flag sealed with the value, or false when none opens, and no one can read it until replaced.
   */
  tampered: z.literal(true).optional(),
});
export type VaultEntry = z.infer<typeof VaultEntry>;

/**
 * A session's browser (ADR-010): a named persistent profile on its node, or isolated (profile null, nothing kept).
 * `join` (ADR-040): it has no browser of its own and works in the one of that session, on the same computer, tabs and
 * logins and all; `profile` is then null in what is asked, and the joined browser's own in what a session reports.
 */
export const SessionBrowser = z.object({ profile: VaultName.nullable(), join: z.string().min(1).max(64).optional() });
export type SessionBrowser = z.infer<typeof SessionBrowser>;

/**
 * A session's own git worktree (N-7), made by its node inside the repository: the folder, its branch, the commit it
 * started from and the repository's main checkout. Removing the session removes it only when nothing would be lost
 * (ADR-025); otherwise it stays, and Fleet says where and why (WorktreeFate).
 */
export const SessionWorktree = z.object({ path: z.string(), branch: z.string(), base: z.string(), repo: z.string() });
export type SessionWorktree = z.infer<typeof SessionWorktree>;

/** What became of a session's worktree when the session was removed (N-7, ADR-025). */
export const WORKTREE_FATES = ['removing', 'removed', 'partly', 'kept'] as const;
/**
 * One shape for the forget's answer and for the node event `session.worktree` (its `data`). The answer says `removing` (git
 * removes it after the answer) or `kept` (`removed` for one whose folder was already gone). The event, sent once for each removed session that had one, however it went, says
 * `removed`, `partly` (part of the folder is gone and the rest stays: git gave up, or the node stopped meanwhile) or `kept`.
 * `reason`: Fleet's words for why it stays, or for what stays with it removed (its branch). `tip`: the branch's last
 * commit, which undoes a removal (`git branch <branch> <tip>`, then `git worktree add <path> <branch>`).
 */
export const WorktreeFate = z.object({
  path: z.string(),
  branch: z.string(),
  fate: z.enum(WORKTREE_FATES),
  reason: z.string().optional(),
  tip: z.string().optional(),
});
export type WorktreeFate = z.infer<typeof WorktreeFate>;

/** The id of one spawn (SpawnParams.spawnId, ADR-010 §7, V-4), the hub's or the page's own: a spawn's session is matched to it by this alone. */
export const SpawnId = z.string().min(1).max(64);

/** What the supervisor may do to a session (D-3): observe = read + suggest, drive = act. */
export const SupervisorGrant = z.enum(['observe', 'drive']);
export type SupervisorGrant = z.infer<typeof SupervisorGrant>;

/**
 * What a worker asks to be allowed. `summary`: all a yes would allow, for whoever answers. `brief`: what of it may be written
 * down (an event, the audit log): never the values given to a tool Fleet does not know, which can be a password typed into a
 * page (ADR-010 §4). A node of an older release sends none, and its summary holds no such values. `at`: when it asked, which tells
 * it from the same words asked again.
 */
export const PendingPermission = z.object({
  tool: z.string(), summary: z.string(), brief: z.string().optional(), at: z.string().optional(),
  /** Of what the sandbox asks by itself (`tool`: NETWORK, asks.ts; its `summary` is the website): the option that stops the asking, in Claude Code's own words; null: it has one that the node could not read. Absent: it has none, any other question, or an older node. */
  always: z.string().nullable().optional(),
  /** When it was first asked, where that was told under this as `at` before it got a later one (its hook came after its dialog, or it is asked anew in its place: A-23): one question, for who counts them and says since when it waits. No answer is judged by it. */
  seenAt: z.string().optional(),
});

export const SessionInfo = z.object({
  /** Fleet's id of the session (UUID), which its first conversation in Claude Code has too (--session-id). After a /clear, a /resume or a copy Claude Code goes on under another: the one in `transcriptPath`. */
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
  /** `gate: trust` is about another folder than `cwd`, as `/cd` and `/add-dir` ask: no button of Fleet's answers it, only its terminal. An older node never says so. */
  otherFolder: z.boolean().optional(),
  pid: z.number().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** When it came into `state`: how long it waits, or works. One that was idle as its computer's Fleet restarted, and is idle after it, is so since before. */
  stateAt: z.string().optional(),
  lastPrompt: z.string().nullable().optional(),
  /**
   * The prompt it was started with (SpawnParams.prompt), until it took it. `why`: it did not go in, and nobody types it by itself any more (but the hub a task's, docs/spec.md
   * «Tasks»): then it stands here until the session takes those words, whoever sends them. Null: it waits to go in, or to be taken. `unsure`: it was typed, its Enter pressed,
   * and nothing said that it was taken: it may have it, and nobody, the hub neither, sends it again by itself. Absent: it had none, it has it, or an older node.
   */
  firstPrompt: z.object({ text: z.string(), why: z.string().nullable(), unsure: z.boolean().optional() }).nullable().optional(),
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
  pendingPermission: PendingPermission.nullable().optional(),
  /** Its browser, if it has one (ADR-010). */
  browser: SessionBrowser.nullable().optional(),
  /**
   * While its browser is open (W-2, ADR-040): the site of the tab in front (`siteOf`: a host's name, never a title or a
   * path; null for a blank tab or a page that is no site), and whether the owner holds it, so that the session's own
   * browser tools wait. `touched`: the owner has held this session's browser since the session started, so it may hold a login of theirs
   * (an older hub strips it, an older node never sends it). Absent: no browser is open, or its node is older.
   */
  browsing: z.object({ site: z.string().max(253).nullable(), held: z.boolean(), touched: z.boolean().optional() }).nullable().optional(),
  /** Names of the vault secrets granted to it (ADR-010); never values. */
  secrets: z.array(VaultName).optional(),
  /** The id of the spawn that started it (SpawnParams.spawnId), kept by the node for its whole life: the page knows by it a session it asked for. */
  spawnId: SpawnId.optional(),
  /**
   * The id of the domain a worker works for (ADR-021): the hub's word, written over whatever its computer reports. Absent:
   * not a worker (Lysica works for all of them), or an older hub; a worker without one counts as in DEFAULT_DOMAIN. It may
   * name a domain the owner's file no longer has.
   */
  domain: z.string().optional(),
  /** The git worktree made for it (N-7); absent when it runs in the folder it was given. `cwd` is inside it. */
  worktree: SessionWorktree.nullable().optional(),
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
  /** It can start a session in its own git worktree (N-7). Absent: it predates them, and the hub never asks it to. */
  worktrees: z.boolean().optional(),
  /** Why it cannot, said by a node that understands worktrees: git missing, or older than 2.31. */
  worktreesRefusal: z.string().optional(),
  /** It keeps the question whether to trust a folder for the owner (NodeHello, A-23). False or absent: an older node, which does not. */
  guardsTrust: z.boolean().optional(),
  /** Its no to a question of Claude's own is Esc (NodeHello). False or absent: an older node, to which the hub sends the bare Esc itself. */
  dismissesQuestions: z.boolean().optional(),
  /** It takes the owner's pictures for a session (NodeHello, ADR-044). False or absent: an older node, which takes none. */
  pictures: z.boolean().optional(),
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
/** The kinds of event a computer may write; the hub refuses any other from one (its fleet/intake.ts). */
export const COMPUTER_EVENTS = /^(?:hook|session|account|node)\./;

/**
 * How far the one who wrote a text could be trusted then (the harness's integrity): `principal` is the owner; `model`
 * Lysica while nothing from outside was in her conversation, or the hub itself; `untrusted` Lysica after she had read
 * a worker, a page or a mail. Kept with her words (A-17), so that a later conversation is never handed what an outside
 * text may have put in them. Absent where nobody recorded it: read as `untrusted`, unless the owner wrote it.
 */
export const WrittenWith = z.enum(['untrusted', 'model', 'principal', 'record']);
export type WrittenWith = z.infer<typeof WrittenWith>;

export const Suggestion = z.object({
  id: z.number(),
  sessionId: z.string(),
  text: z.string(),
  integrity: WrittenWith.optional(),
  /** `sending`: the owner accepted it and its text is on the way to the worker. */
  status: z.enum(['pending', 'sending', 'accepted', 'dismissed']),
  createdAt: z.string(),
  resolvedAt: z.string().nullable().optional(),
});
export type Suggestion = z.infer<typeof Suggestion>;

/**
 * How a task proves it is done (RFC 002 §4, A-4): a worker's «done» is a claim; the hub decides. `file`: a file exists
 * under the session's folder (and holds `contains`, when given), checked by the node. `owner`: the owner confirms.
 */
export const DoneCheck = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('file'), path: z.string().min(1).max(500), contains: z.string().min(1).max(200).optional() }),
  z.object({ kind: z.literal('owner') }),
]);
export type DoneCheck = z.infer<typeof DoneCheck>;

export const TASK_STATUSES = ['queued', 'working', 'verifying', 'suspended', 'solved', 'residual', 'canceled'] as const;
export const TaskStatus = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof TaskStatus>;
/**
 * Why a task ended without being solved: a closed list (the harness's residual reasons, in Fleet's words). After `deadline`,
 * one that never got a worker also says what it waited for.
 */
export const TASK_RESIDUALS = ['check_failed', 'check_unavailable', 'worker_exited', 'spawn_failed', 'deadline', 'owner_rejected', 'retry_dismissed', 'no_account'] as const;
export type TaskResidual = (typeof TASK_RESIDUALS)[number];

/** A task: a brief the hub hands a worker, with a lease while it works and an outcome only a check can make solved. */
export const TaskInfo = z.object({
  id: z.number(),
  /** The caller's key: the same key twice is the same task. */
  key: z.string(),
  objective: z.string(),
  output: z.string(),
  done: DoneCheck,
  nodeId: z.string(),
  cwd: z.string(),
  accountId: z.string().nullable(),
  model: z.string().nullable(),
  sessionId: z.string().nullable(),
  /** Which of the owner's domains it is in (domains.ts): filled as the hub answers a GET, never stored. */
  domain: z.string().optional(),
  status: TaskStatus,
  attempts: z.number(),
  maxAttempts: z.number(),
  leaseUntil: z.string().nullable(),
  deadlineAt: z.string(),
  /** The last check's word, or the residual reason. */
  reason: z.string().nullable(),
  verified: z.boolean(),
  createdBy: z.string(),
  /** Of the words she gave it (objective, output, folder), when Lysica filed it. */
  integrity: WrittenWith.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** When the task's first worker started, on its computer's clock: a done file must be newer. */
  startedAt: z.string().nullable(),
  /** The hub's last decision on the task (claim, check, retry): a worker idle long after it is checked again. */
  checkedAt: z.string().nullable(),
  /** The suggestion holding the task's retry while the owner decides (a retry Lysica may not send to an observed worker). */
  suggestionId: z.number().nullable(),
  /** A start of it once got no answer and cost no attempt: the next one that gets none costs one. */
  startLost: z.boolean().optional(),
  finishedAt: z.string().nullable(),
  /**
   * Of an end the supervisor is told of (A-25): the event in which she was, her prompt with the note, or null while she is still to
   * be, also after notes on it that did not go in. Absent: nobody is told of it, as it goes on, was canceled, is the owner's own or a routine's, or ended before Fleet told of any.
   */
  toldIn: z.number().nullable().optional(),
});
export type TaskInfo = z.infer<typeof TaskInfo>;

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
